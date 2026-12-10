'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Dialog } from '@astryxdesign/core/Dialog';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { looksLikeGeminiKey, maskKey, readUserKey, removeUserKey, saveUserKey } from '@/lib/byok';

const AI_STUDIO_URL = 'https://aistudio.google.com/apikey';
const INVALID_SHAPE = "That doesn't look like a Gemini key";
const INVALID_KEY = 'Invalid key';

export function KeyBanner() {
  const [savedKey, setSavedKey] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [fieldStatus, setFieldStatus] = useState<{ type: 'error' | 'success'; message?: string } | undefined>();
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    // Hydrate from localStorage after mount; the no-key banner is server-rendered.
    setSavedKey(readUserKey());
  }, []);

  function openDialog() {
    setDraft('');
    setFieldStatus(undefined);
    setFeedback(null);
    setIsOpen(true);
  }

  function closeDialog() {
    setIsOpen(false);
    setDraft('');
    setFieldStatus(undefined);
    setFeedback(null);
  }

  /** Shape check only - the real proof is the Test Key round trip. */
  function validate(value: string): boolean {
    if (!looksLikeGeminiKey(value)) {
      setFieldStatus({ type: 'error', message: INVALID_SHAPE });
      setFeedback(null);
      return false;
    }
    setFieldStatus(undefined);
    return true;
  }

  /** Test Key always round-trips: the endpoint reports "Invalid key" for bad shapes too. */
  async function testKey(value: string) {
    if (isTesting) return;
    const candidate = value.trim();
    if (!candidate) {
      setFeedback({ type: 'error', message: INVALID_KEY });
      return;
    }
    setIsTesting(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/test-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: candidate }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setFeedback({ type: 'error', message: data.error || INVALID_KEY });
        return;
      }
      setFieldStatus({ type: 'success', message: 'Key works - real Gemini' });
      setFeedback({ type: 'success', message: 'Key works. Save it to use real Coach generation.' });
    } catch {
      setFeedback({ type: 'error', message: 'Could not reach the test endpoint. Try again.' });
    } finally {
      setIsTesting(false);
    }
  }

  function saveKey(value: string) {
    if (!validate(value)) return;
    setIsSaving(true);
    saveUserKey(value);
    setSavedKey(value.trim());
    setIsSaving(false);
    closeDialog();
  }

  function clearKey() {
    removeUserKey();
    setSavedKey('');
    closeDialog();
  }

  return (
    <>
      {savedKey ? (
        <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
          <Badge variant="success" label={`Using Your Key - Real Gemini · ${maskKey(savedKey)}`} />
          <HStack gap={2} wrap="wrap">
            <Button label="Change / Remove Key" variant="secondary" size="sm" onClick={openDialog} />
          </HStack>
        </HStack>
      ) : (
        <Banner
          status="warning"
          title="Add your Gemini API key for real Coach generation (free). Or continue in Demo Mode."
          description={
            <Link href={AI_STUDIO_URL} isExternalLink hasUnderline>
              Get free key from AI Studio
            </Link>
          }
          endContent={
            <Button label="Add Key" variant="primary" size="sm" onClick={openDialog} />
          }
        />
      )}

      <Dialog isOpen={isOpen} onOpenChange={(next) => (next ? openDialog() : closeDialog())} width={440} purpose="form">
        <VStack gap={4} width="100%">
          <VStack gap={2}>
            <Text weight="semibold" size="lg">
              Your Gemini API Key
            </Text>
            <Text color="secondary">
              Your key stays in YOUR browser only. We never save it on our server. Get a free key from{' '}
              <Link href={AI_STUDIO_URL} isExternalLink hasUnderline>
                AI Studio
              </Link>
              .
            </Text>
            {savedKey ? (
              <Text type="supporting" color="secondary">
                Saved key: {maskKey(savedKey)}
              </Text>
            ) : null}
          </VStack>

          <TextInput
            label="Gemini API key"
            type="password"
            placeholder="AIza..."
            value={draft}
            onChange={(value) => {
              setDraft(value);
              setFieldStatus(undefined);
              setFeedback(null);
            }}
            onEnter={() => saveKey(draft)}
            autoComplete="off"
            hasSpellCheck={false}
            isRequired
            status={fieldStatus}
            description={savedKey ? 'Leave empty to keep your current key, or paste a new one to replace it.' : undefined}
          />

          {feedback ? (
            <Text color={feedback.type === 'error' ? 'accent' : 'secondary'} type="supporting">
              {feedback.message}
            </Text>
          ) : null}

          <HStack gap={2} wrap="wrap" width="100%">
            <Button
              label="Save Key"
              variant="primary"
              isLoading={isSaving}
              onClick={() => (draft.trim() ? saveKey(draft) : savedKey ? closeDialog() : validate(draft))}
            />
            <Button
              label="Test Key"
              variant="secondary"
              isLoading={isTesting}
              onClick={() => testKey(draft.trim() || savedKey)}
            />
            <Button label="Cancel" variant="ghost" onClick={closeDialog} />
            <Button label="Remove Key" variant="ghost" onClick={clearKey} isDisabled={!savedKey} />
          </HStack>
        </VStack>
      </Dialog>
    </>
  );
}
