'use strict';
// lib/langgraph/sqlite-checkpointer.js - persistent LangGraph checkpointer
// backed by Node 22+ built-in `node:sqlite` (DatabaseSync, WAL mode).
//
// Avoids native addons like better-sqlite3 so macOS Apple Silicon and Windows
// teammates install cleanly with zero C++ rebuilds. Uses a dedicated SQLite
// file by default so LangGraph state never collides with arunachala-ledger.db.

const path = require('path');
const { BaseCheckpointSaver, copyCheckpoint } = require('@langchain/langgraph-checkpoint');

let DatabaseSync;
try {
  DatabaseSync = require('node:sqlite').DatabaseSync;
} catch (_) {
  DatabaseSync = null;
}

class NodeSqliteSaver extends BaseCheckpointSaver {
  constructor(dbPath = ':memory:', serde) {
    super(serde);
    if (!DatabaseSync) {
      throw new Error('node:sqlite DatabaseSync is required (Node >= 22)');
    }
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS lg_checkpoints (
        thread_id TEXT NOT NULL,
        checkpoint_ns TEXT NOT NULL DEFAULT '',
        checkpoint_id TEXT NOT NULL,
        parent_checkpoint_id TEXT,
        checkpoint_type TEXT NOT NULL,
        checkpoint_blob BLOB NOT NULL,
        metadata_type TEXT NOT NULL,
        metadata_blob BLOB NOT NULL,
        PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
      );
      CREATE TABLE IF NOT EXISTS lg_writes (
        thread_id TEXT NOT NULL,
        checkpoint_ns TEXT NOT NULL DEFAULT '',
        checkpoint_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        idx INTEGER NOT NULL,
        channel TEXT NOT NULL,
        value_type TEXT NOT NULL,
        value_blob BLOB NOT NULL,
        PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
      );
    `);
  }

  close() {
    this.db.close();
  }

  async _readTuple(row) {
    const [checkpoint, metadata] = await Promise.all([
      this.serde.loadsTyped(row.checkpoint_type, Buffer.from(row.checkpoint_blob)),
      this.serde.loadsTyped(row.metadata_type, Buffer.from(row.metadata_blob)),
    ]);
    const writeRows = this.db
      .prepare(
        `SELECT task_id, channel, value_type, value_blob
         FROM lg_writes
         WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?
         ORDER BY task_id, idx`
      )
      .all(row.thread_id, row.checkpoint_ns, row.checkpoint_id);
    const pendingWrites = await Promise.all(
      writeRows.map(async (w) => [
        w.task_id,
        w.channel,
        await this.serde.loadsTyped(w.value_type, Buffer.from(w.value_blob)),
      ])
    );
    const tuple = {
      config: {
        configurable: {
          thread_id: row.thread_id,
          checkpoint_ns: row.checkpoint_ns,
          checkpoint_id: row.checkpoint_id,
        },
      },
      checkpoint,
      metadata,
      pendingWrites,
    };
    if (row.parent_checkpoint_id) {
      tuple.parentConfig = {
        configurable: {
          thread_id: row.thread_id,
          checkpoint_ns: row.checkpoint_ns,
          checkpoint_id: row.parent_checkpoint_id,
        },
      };
    }
    return tuple;
  }

  async getTuple(config) {
    const threadId = config?.configurable?.thread_id;
    const ns = config?.configurable?.checkpoint_ns ?? '';
    const checkpointId = config?.configurable?.checkpoint_id;
    if (!threadId) return undefined;

    const row = checkpointId
      ? this.db
          .prepare(
            `SELECT * FROM lg_checkpoints
             WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?`
          )
          .get(threadId, ns, checkpointId)
      : this.db
          .prepare(
            `SELECT * FROM lg_checkpoints
             WHERE thread_id = ? AND checkpoint_ns = ?
             ORDER BY checkpoint_id DESC LIMIT 1`
          )
          .get(threadId, ns);

    return row ? this._readTuple(row) : undefined;
  }

  async *list(config, options) {
    const threadId = config?.configurable?.thread_id;
    const ns = config?.configurable?.checkpoint_ns;
    const beforeId = options?.before?.configurable?.checkpoint_id;
    const clauses = [];
    const params = [];
    if (threadId !== undefined) {
      clauses.push('thread_id = ?');
      params.push(threadId);
    }
    if (ns !== undefined) {
      clauses.push('checkpoint_ns = ?');
      params.push(ns);
    }
    if (beforeId) {
      clauses.push('checkpoint_id < ?');
      params.push(beforeId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM lg_checkpoints ${where} ORDER BY checkpoint_id DESC`)
      .all(...params);

    let yielded = 0;
    const limit = options?.limit;
    for (const row of rows) {
      if (limit !== undefined && yielded >= limit) break;
      const tuple = await this._readTuple(row);
      if (options?.filter) {
        const match = Object.entries(options.filter).every(([k, v]) => tuple.metadata?.[k] === v);
        if (!match) continue;
      }
      yielded += 1;
      yield tuple;
    }
  }

  async put(config, checkpoint, metadata) {
    const threadId = config?.configurable?.thread_id;
    const ns = config?.configurable?.checkpoint_ns ?? '';
    const parentId = config?.configurable?.checkpoint_id ?? null;
    if (!threadId) throw new Error('thread_id is required for checkpoint persistence');

    const copy = copyCheckpoint(checkpoint);
    const [[cpType, cpBlob], [metaType, metaBlob]] = await Promise.all([
      this.serde.dumpsTyped(copy),
      this.serde.dumpsTyped(metadata ?? {}),
    ]);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO lg_checkpoints
         (thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id,
          checkpoint_type, checkpoint_blob, metadata_type, metadata_blob)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        threadId,
        ns,
        copy.id,
        parentId,
        cpType,
        Buffer.from(cpBlob),
        metaType,
        Buffer.from(metaBlob)
      );

    return {
      configurable: {
        thread_id: threadId,
        checkpoint_ns: ns,
        checkpoint_id: copy.id,
      },
    };
  }

  async putWrites(config, writes, taskId) {
    const threadId = config?.configurable?.thread_id;
    const ns = config?.configurable?.checkpoint_ns ?? '';
    const checkpointId = config?.configurable?.checkpoint_id;
    if (!threadId || !checkpointId) return;

    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO lg_writes
       (thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel, value_type, value_blob)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (let idx = 0; idx < writes.length; idx += 1) {
      const [channel, value] = writes[idx];
      const [valType, valBlob] = await this.serde.dumpsTyped(value);
      stmt.run(threadId, ns, checkpointId, taskId, idx, channel, valType, Buffer.from(valBlob));
    }
  }

  async deleteThread(threadId) {
    this.db.prepare('DELETE FROM lg_checkpoints WHERE thread_id = ?').run(threadId);
    this.db.prepare('DELETE FROM lg_writes WHERE thread_id = ?').run(threadId);
  }
}

function createSqliteCheckpointer(dbPath = path.join(process.cwd(), 'logs', 'langgraph-state.db')) {
  return new NodeSqliteSaver(dbPath);
}

module.exports = { NodeSqliteSaver, createSqliteCheckpointer };
