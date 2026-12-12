'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { duplicatePack, listPacks, removePack, savePack } from '@/lib/store';
import { Pack } from '@/lib/types';

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-ai';
}

async function downloadPack(pack: Pack) {
  const response = await fetch('/api/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      input: pack.input,
      persona: pack.persona,
      samples: pack.samples,
      extraPairs: pack.extraPairs,
      knowledgeText: pack.knowledgeText,
    }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data?.error || 'Could not build ZIP');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ForgeMyAI-${slugify(pack.persona.persona_name)}-v${pack.version ?? 1}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function MyAIsPage() {
  const [packs, setPacks] = useState<Pack[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  function refresh() {
    setPacks(listPacks());
  }

  useEffect(() => {
    refresh();
  }, []);

  const filtered = packs.filter((p) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      p.persona.persona_name.toLowerCase().includes(q) ||
      p.input.idea.toLowerCase().includes(q) ||
      (p.input.personality || '').toLowerCase().includes(q)
    );
  });

  async function onDownload(pack: Pack) {
    setError(null);
    setBusyId(pack.id);
    try {
      await downloadPack(pack);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function onShare(pack: Pack) {
    const url = `${window.location.origin}/create?prompt=${encodeURIComponent(pack.input.idea)}&model=${encodeURIComponent(pack.input.baseModel)}&personality=${encodeURIComponent(pack.input.personality)}&language=${encodeURIComponent(pack.input.language)}`;
    await navigator.clipboard.writeText(url);
    setError(null);
  }

  function onDuplicate(pack: Pack) {
    duplicatePack(pack);
    refresh();
  }

  function onDelete(id: string) {
    if (!window.confirm('Delete this AI? This cannot be undone.')) return;
    removePack(id);
    refresh();
  }

  return (
    <VStack gap={6} paddingBlock={8} paddingInline={4} maxWidth={1120} width="100%" style={{ margin: '0 auto' }}>
      <HStack gap={3} hAlign="between" width="100%" wrap="wrap" vAlign="end">
        <VStack gap={1}>
          <Heading level={1} type="display-2">My AIs</Heading>
          <Text color="secondary">Your local AI dashboard (saved in this browser). Chat, update, duplicate, share, or download.</Text>
        </VStack>
        <Button label="Create new AI" variant="primary" href="/create" />
      </HStack>

      <TextInput
        label="Search"
        placeholder="Filter by name..."
        value={query}
        onChange={setQuery}
        width={360}
      />

      {error ? <Banner status="error" title="Action failed" description={error} /> : null}

      {filtered.length === 0 ? (
        <Card padding={6} variant="muted">
          <VStack gap={3} hAlign="center">
            <Text color="secondary">No AIs yet{query ? ' for this search' : ''}.</Text>
            <Button label="Create your first AI" variant="primary" href="/create" />
          </VStack>
        </Card>
      ) : null}

      <div className="grid w-full gap-4 md:grid-cols-2">
        {filtered.map((pack) => {
          const qas = pack.samples.length + pack.extraPairs.length;
          return (
            <Card key={pack.id} padding={5} elevation="low">
              <VStack gap={3}>
                <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
                  <VStack gap={1}>
                    <Heading level={3}>{pack.persona.persona_name}</Heading>
                    <Text color="secondary" type="supporting">{pack.input.idea}</Text>
                  </VStack>
                  <Badge variant="info" label={`v${pack.version ?? 1}`} />
                </HStack>
                <VStack gap={1}>
                  <Text type="supporting" color="secondary">Job: Replaces: {pack.input.job || 'A redundant job you repeat'}</Text>
                  <Text type="supporting" color="secondary">Time saved: ~{(((pack.input.timesPerDay || 0) * (pack.input.minsPerTask || 0) * 7) / 60).toFixed(1)} hrs / week ({pack.input.timesPerDay || 0}×{pack.input.minsPerTask || 0} min/day)</Text>
                </VStack>
                <HStack gap={2} wrap="wrap">
                  <Badge variant="neutral" label={pack.input.personality} />
                  <Badge variant="neutral" label={pack.input.language} />
                  <Badge variant="neutral" label={`${qas} Q&As`} />
                  <Badge variant={pack.demoMode ? 'warning' : 'success'} label={pack.demoMode ? 'Demo' : 'Real'} />
                  <Badge variant="info" label={pack.trainStatus || 'Not Trained'} />
                </HStack>
                <Text color="secondary" type="supporting">
                  Created {new Date(pack.createdAt).toLocaleString()} {pack.updatedAt ? `· Updated ${new Date(pack.updatedAt).toLocaleString()}` : ''}
                </Text>
                <HStack gap={2} wrap="wrap">
                  <Button label="Chat" variant="secondary" size="sm" href={`/result/${pack.id}`} />
                  <Button label="Update" variant="secondary" size="sm" href={`/update?id=${pack.id}`} />
                  <Button label="Upload Test Results" variant="secondary" size="sm" href={`/retrain?id=${pack.id}`} />
                  <Button label="Duplicate" variant="secondary" size="sm" onClick={() => onDuplicate(pack)} />
                  <Button label="Share" variant="secondary" size="sm" onClick={() => onShare(pack)} />
                  <Button label={busyId === pack.id ? 'Zipping...' : 'Download ZIP'} variant="primary" size="sm" onClick={() => onDownload(pack)} isDisabled={busyId === pack.id} />
                  <Button label="Delete" variant="secondary" size="sm" onClick={() => onDelete(pack.id)} />
                </HStack>
              </VStack>
            </Card>
          );
        })}
      </div>
    </VStack>
  );
}
