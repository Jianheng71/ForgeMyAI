'use client';

import { useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import {
  readActiveProvider,
  readCustomBaseUrl,
  readProviderKey,
  readProviderModel,
} from '@/lib/byok';
import { Persona } from '@/lib/types';

const MAX_USER_MESSAGES = 10;

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

export function ChatPreview({ persona, knowledgeText = '' }: { persona: Persona; knowledgeText?: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastReplyWasDemo, setLastReplyWasDemo] = useState(false);

  const userTurns = messages.filter((message) => message.role === 'user').length;
  const remaining = MAX_USER_MESSAGES - userTurns;

  async function send() {
    const content = draft.trim();
    if (!content || isSending || remaining <= 0) return;

    const next: Message[] = [...messages, { role: 'user', content }];
    setMessages(next);
    setDraft('');
    setIsSending(true);
    setError(null);

    try {
      const provider = readActiveProvider();
      const userKey = readProviderKey(provider);
      const model = readProviderModel(provider);
      const baseUrl = readCustomBaseUrl();
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-coach-provider': provider,
          ...(model ? { 'x-coach-model': model } : {}),
          ...(baseUrl ? { 'x-coach-base-url': baseUrl } : {}),
          ...(userKey ? { 'x-coach-key': userKey } : {}),
          // backward compat
          ...(provider === 'gemini' && userKey ? { 'x-gemini-key': userKey } : {}),
        },
        body: JSON.stringify({ persona, messages: next, knowledgeText }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Chat failed');
      setMessages([...next, { role: 'assistant', content: data.reply }]);
      setLastReplyWasDemo(Boolean(data.demoMode));
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setIsSending(false);
    }
  }

  return (
    <VStack gap={3} width="100%">
      <HStack gap={2} hAlign="between" width="100%">
        <Heading level={2}>Chat preview</Heading>
        <Badge variant={remaining > 0 ? 'info' : 'neutral'} label={`${remaining} of ${MAX_USER_MESSAGES} messages left`} />
      </HStack>

      {/* Stays visible for the whole conversation, whatever is on screen. */}
      <Banner
        status="error"
        title="PREVIEW - This is Coach pretending to be Trainee. Real trained model will sound different."
        description="Demo Chat - Preview Only when no key is used. The Coach role-plays your Trainee so you can test the personality before training."
      />

      <Card padding={4} elevation="low">
        <VStack gap={3} width="100%">
          <div className="flex max-h-80 min-h-40 w-full flex-col gap-3 overflow-y-auto">
            {messages.length === 0 ? (
              <Text color="secondary" justify="center">
                Say hi to {persona.persona_name}. Ask something your users would ask.
              </Text>
            ) : (
              messages.map((message, index) => (
                <div key={index} className="flex w-full flex-col gap-1">
                  <Banner
                    status="error"
                    title="PREVIEW - This is Coach pretending to be Trainee. Real trained model will sound different."
                  />
                  <div
                    className={
                      message.role === 'user'
                        ? 'chat-bubble-user max-w-[85%] bg-neutral-900 px-4 py-2 text-white'
                        : 'chat-bubble-ai max-w-[85%] bg-neutral-100 px-4 py-2 text-neutral-900'
                    }
                  >
                    <Text color="inherit">{message.content}</Text>
                  </div>
                </div>
              ))
            )}
          </div>

          <HStack gap={2} width="100%" vAlign="end">
            <TextInput
              label="Message"
              isLabelHidden
              placeholder={remaining > 0 ? `Ask ${persona.persona_name} something...` : 'Preview limit reached'}
              value={draft}
              onChange={(value) => setDraft(value)}
              onEnter={send}
              isDisabled={remaining <= 0}
              width="100%"
            />
            <Button
              label="Send"
              variant="primary"
              isLoading={isSending}
              isDisabled={!draft.trim() || remaining <= 0}
              onClick={send}
            />
          </HStack>

          {lastReplyWasDemo ? (
            <Text type="supporting" color="secondary">
              Demo reply: add GEMINI_API_KEY to .env for real in-character chat.
            </Text>
          ) : null}
          {error ? <Text color="accent">{error}</Text> : null}
        </VStack>
      </Card>
    </VStack>
  );
}
