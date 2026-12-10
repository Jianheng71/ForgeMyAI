'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { Heading } from '@astryxdesign/core/Heading';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import {
  maskApiKey,
  readActiveProvider,
  readCustomBaseUrl,
  readProviderKey,
  readProviderModel,
  removeProviderKey,
  saveActiveProvider,
  saveCustomBaseUrl,
  saveProviderKey,
  saveProviderModel,
} from '@/lib/byok';
import { looksLikeKey, PROVIDER_CONFIG, ProviderId, PROVIDERS } from '@/lib/providers';

const PROVIDER_OPTIONS = PROVIDERS.map((id) => ({
  value: id,
  label: PROVIDER_CONFIG[id].label,
}));

export function KeyBanner() {
  const [provider, setProvider] = useState<ProviderId>('gemini');
  const [model, setModel] = useState(PROVIDER_CONFIG.gemini.defaultModel);
  const [baseUrl, setBaseUrl] = useState('');
  const [keys, setKeys] = useState<Record<ProviderId, string>>({
    gemini: '',
    openai: '',
    claude: '',
    deepseek: '',
    openrouter: '',
    custom: '',
  });
  const [draftKey, setDraftKey] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  const [isTesting, setIsTesting] = useState(false);

  // Hydrate from localStorage after mount (server renders the no-key/default state).
  useEffect(() => {
    const active = readActiveProvider();
    const nextKeys = {} as Record<ProviderId, string>;
    for (const id of PROVIDERS) nextKeys[id] = readProviderKey(id);
    setProvider(active);
    setModel(readProviderModel(active));
    setBaseUrl(readCustomBaseUrl());
    setKeys(nextKeys);
    setDraftKey(nextKeys[active] ?? '');
  }, []);

  function switchProvider(next: ProviderId) {
    setProvider(next);
    setModel(readProviderModel(next));
    setDraftKey(keys[next] ?? '');
    setFeedback(null);
    saveActiveProvider(next);
  }

  function onModelChange(value: string) {
    setModel(value);
    saveProviderModel(provider, value);
  }

  function onBaseUrlChange(value: string) {
    setBaseUrl(value);
    saveCustomBaseUrl(value);
  }

  function onDraftChange(value: string) {
    setDraftKey(value);
    setFeedback(null);
  }

  function saveKey() {
    const trimmed = draftKey.trim();
    if (!trimmed) {
      setFeedback({ type: 'error', message: 'Paste an API key first.' });
      return;
    }
    if (!looksLikeKey(provider, trimmed)) {
      setFeedback({ type: 'error', message: `That doesn't look like a ${PROVIDER_CONFIG[provider].label} key.` });
      return;
    }
    if (provider === 'custom' && !baseUrl.trim()) {
      setFeedback({ type: 'error', message: 'Custom provider needs a Base URL.' });
      return;
    }
    saveProviderKey(provider, trimmed);
    saveProviderModel(provider, model.trim() || PROVIDER_CONFIG[provider].defaultModel);
    if (provider === 'custom') saveCustomBaseUrl(baseUrl);
    setKeys((prev) => ({ ...prev, [provider]: trimmed }));
    setFeedback({ type: 'success', message: `Saved. Using your ${PROVIDER_CONFIG[provider].label} key for real generation.` });
  }

  function clearKey() {
    removeProviderKey(provider);
    setKeys((prev) => ({ ...prev, [provider]: '' }));
    setDraftKey('');
    setFeedback({ type: 'success', message: `${PROVIDER_CONFIG[provider].label} key removed. Demo Mode will be used unless a server key exists.` });
  }

  async function testKey() {
    if (isTesting) return;
    const candidate = draftKey.trim() || keys[provider];
    if (!candidate) {
      setFeedback({ type: 'error', message: `Invalid key for ${PROVIDER_CONFIG[provider].label}` });
      return;
    }
    if (provider === 'custom' && !baseUrl.trim()) {
      setFeedback({ type: 'error', message: 'Custom provider needs a Base URL.' });
      return;
    }
    setIsTesting(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/test-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: candidate,
          provider,
          model: model.trim() || PROVIDER_CONFIG[provider].defaultModel,
          baseUrl: baseUrl.trim() || undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setFeedback({ type: 'error', message: data.error || `Invalid key for ${PROVIDER_CONFIG[provider].label}` });
        return;
      }
      setFeedback({ type: 'success', message: `Key works — ${PROVIDER_CONFIG[provider].label} (${model.trim() || PROVIDER_CONFIG[provider].defaultModel}).` });
    } catch {
      setFeedback({ type: 'error', message: `Could not reach ${PROVIDER_CONFIG[provider].label}. Try again.` });
    } finally {
      setIsTesting(false);
    }
  }

  const cfg = PROVIDER_CONFIG[provider];
  const saved = keys[provider];
  const activeModel = model.trim() || cfg.defaultModel;

  return (
    <VStack gap={3} width="100%">
      <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
        <Heading level={3}>Coach Provider</Heading>
        {saved ? (
          <Badge variant="success" label={`Using Your ${cfg.label} Key - ${activeModel} · ${maskApiKey(saved)}`} />
        ) : (
          <Badge variant="warning" label={`No ${cfg.label} key - Demo Mode`} />
        )}
      </HStack>

      {!saved ? (
        <Banner
          status="error"
          title="Demo Mode - Preview Data Only"
          description={
            <Text color="secondary">
              Add your real key for real 500 Q&As you can train on. This preview ZIP is for inspection — training on it will give a weak model.
              {cfg.getKeyUrl ? (
                <>
                  {' '}
                  <Link href={cfg.getKeyUrl} isExternalLink hasUnderline>
                    Get a {cfg.label} key
                  </Link>
                </>
              ) : null}
            </Text>
          }
        />
      ) : null}

      <HStack gap={3} width="100%" wrap="wrap" vAlign="end">
        <Selector
          label="Provider"
          options={PROVIDER_OPTIONS}
          value={provider}
          onChange={(value) => switchProvider(value as ProviderId)}
          width={260}
        />
        <TextInput
          label="Model"
          placeholder={cfg.defaultModel || 'model-name'}
          value={model}
          onChange={onModelChange}
          width={320}
        />
        {cfg.needsBaseUrl ? (
          <TextInput
            label="Base URL"
            placeholder="https://api.example.com/v1"
            value={baseUrl}
            onChange={onBaseUrlChange}
            width={360}
          />
        ) : null}
      </HStack>

      <HStack gap={2} width="100%" wrap="wrap" vAlign="end">
        <TextInput
          label={`${cfg.label} API key`}
          placeholder={cfg.placeholder}
          value={draftKey}
          onChange={onDraftChange}
          type="password"
          hasSpellCheck={false}
          width={420}
        />
        <Button label="Save Key" variant="primary" size="sm" onClick={saveKey} />
        <Button label={isTesting ? 'Testing...' : 'Test Key'} variant="secondary" size="sm" onClick={testKey} isDisabled={isTesting} />
                {saved ? <Button label="Remove Key" variant="secondary" size="sm" onClick={clearKey} /> : null}
      </HStack>

      <Text color="secondary" type="supporting">
        Keys stay in this browser (localStorage) and are sent per-request only. Never stored on the server. Never shown in full.
      </Text>

      {feedback ? (
        <Text color={feedback.type === 'error' ? 'accent' : 'secondary'} type="supporting">
          {feedback.message}
        </Text>
      ) : null}
    </VStack>
  );
}
