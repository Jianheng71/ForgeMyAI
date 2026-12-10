'use client';

import { useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';

const MAX_USER_MESSAGES = 5;

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

export function GalleryDemo({ slug, name }: { slug: string; name: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [mode, setMode] = useState<'simulation' | 'trained' | null>(null);
  const [error, setError] = useState<string | null>(null);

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
      const response = await fetch('/api/gallery-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, messages: next }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'Chat failed');
      setMessages([...next, { role: 'assistant', content: data.reply }]);
      setMode(data.mode === 'trained' ? 'trained' : 'simulation');
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setIsSending(false);
    }
  }

  return (
    <Card padding={5} elevation="low">
      <VStack gap={3} width="100%">
        <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
          <Heading level={3}>Live demo: {name}</Heading>
          <HStack gap={2} wrap="wrap">
            <Badge variant={remaining > 0 ? 'info' : 'neutral'} label={`${remaining} of ${MAX_USER_MESSAGES} messages left`} />
            {mode === 'trained' ? (
              <Badge variant="success" label="Real trained model" />
            ) : (
              <Badge variant="warning" label="Preview: Coach simulation, not trained model yet" />
            )}
          </HStack>
        </HStack>
        <Text color="secondary" type="supporting">
          This preview shows how {name} should sound. Unless a real trained GGUF is connected locally, replies are a Coach simulation labeled clearly above, not the trained Qwen model.
        </Text>
        <VStack gap={3} width="100%">
          <div className="flex max-h-80 min-h-40 w-full flex-col gap-3 overflow-y-auto">
            {messages.length === 0 ? (
              <Text color="secondary" justify="center">
                Try: &quot;Teach me how to order milk tea in Cantonese&quot;
              </Text>
            ) : (
              messages.map((message, index) => (
                <div
                  key={index}
                  className={
                    message.role === 'user'
                      ? 'chat-bubble-user max-w-[85%] bg-neutral-900 px-4 py-2 text-white'
                      : 'chat-bubble-ai max-w-[85%] bg-neutral-100 px-4 py-2 text-neutral-900'
                  }
                >
                  <Text color="inherit">{message.content}</Text>
                </div>
              ))
            )}
          </div>
          <HStack gap={2} width="100%" vAlign="end">
            <TextInput
              label="Message"
              isLabelHidden
              placeholder={remaining > 0 ? `Ask ${name} something...` : 'Preview limit reached'}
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
          {error ? <Text color="accent">{error}</Text> : null}
        </VStack>
      </VStack>
    </Card>
  );
}
