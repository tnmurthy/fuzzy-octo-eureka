'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { BaseChatModel } = require('@langchain/core/language_models/chat_models');
const { AIMessage } = require('@langchain/core/messages');
const { runPersonaChat } = require('./persona-chat');

class FakeChatModel extends BaseChatModel {
  constructor(replyMessage, onCall = () => {}) {
    super({});
    this.replyMessage = replyMessage;
    this.onCall = onCall;
  }

  _llmType() {
    return 'fake';
  }

  async _generate(messages) {
    this.onCall(messages);
    return { generations: [{ text: String(this.replyMessage.content || ''), message: this.replyMessage }] };
  }
}

test('runPersonaChat formats messages safely with braces, calls ledger, and parses reply', async () => {
  let seenMessages = null;
  const recorded = [];
  const fakeLlm = new FakeChatModel(
    new AIMessage({
      content: 'Ready to help.',
      usage_metadata: { input_tokens: 25, output_tokens: 4, total_tokens: 29 },
    }),
    (msgs) => {
      seenMessages = msgs;
    }
  );

  const reply = await runPersonaChat({
    llm: fakeLlm,
    model: 'gemma3:4b',
    systemPrompt: 'System rules with JSON {"ok":true}',
    userMessage: 'Explain {foo} and {bar}',
    record: (e) => recorded.push(e),
  });

  assert.equal(reply, 'Ready to help.');
  assert.equal(seenMessages.length, 2);
  assert.equal(seenMessages[0].content, 'System rules with JSON {"ok":true}');
  assert.equal(seenMessages[1].content, 'Explain {foo} and {bar}');
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].provider, 'ollama');
  assert.equal(recorded[0].purpose, 'persona');
  assert.equal(recorded[0].ok, true);
  assert.equal(recorded[0].input_tokens, 25);
  assert.equal(recorded[0].output_tokens, 4);
});

test('runPersonaChat returns fallback text for empty model replies', async () => {
  const fakeLlm = new FakeChatModel(new AIMessage({ content: '   ' }));
  const reply = await runPersonaChat({
    llm: fakeLlm,
    systemPrompt: 'sys',
    userMessage: 'hi',
  });
  assert.equal(reply, 'No response from model.');
});
