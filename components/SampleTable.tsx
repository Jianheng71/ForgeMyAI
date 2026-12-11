'use client';

import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog } from '@astryxdesign/core/Dialog';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Table, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { QAPair } from '@/lib/types';

interface SampleTableProps {
  pairs: QAPair[];
  onChange: (pairs: QAPair[]) => void;
}

type Row = { id: string; question: string; answer: string; [key: string]: unknown };

type EditingSample = { index: number; question: string; answer: string; method: string; reasoning: string; source: string };

export function SampleTable({ pairs, onChange }: SampleTableProps) {
  const [editing, setEditing] = useState<EditingSample | null>(null);
  const hasSource = pairs.some((pair) => Boolean(pair.source));

  const rows: Row[] = pairs.map((pair, index) => ({ ...pair, id: String(index) }));

  const columns: TableColumn<Row>[] = [
    {
      key: 'question',
      header: 'Question',
      renderCell: (row: Row) => <Text weight="medium">{row.question}</Text>,
    },
    ...(hasSource
      ? [
          {
            key: 'source',
            header: 'Source',
            renderCell: (row: Row) => (
              <Text color="secondary" type="supporting">
                {(row.source as string) || 'Coach knowledge'}
              </Text>
            ),
          } as TableColumn<Row>,
        ]
      : []),
    {
      key: 'answer',
      header: 'Answer',
      renderCell: (row: Row) => (
        <Text color="secondary" maxLines={4}>
          {row.answer}
        </Text>
      ),
    },
    {
      key: 'actions',
      header: '',
      renderCell: (row: Row) => (
        <HStack gap={1}>
          <Button
            label="Edit"
            size="sm"
            variant="ghost"
            onClick={() =>
              setEditing({
                index: Number(row.id),
                question: row.question,
                answer: row.answer,
                method: (row.method as string) || '',
                reasoning: (row.reasoning as string) || '',
                source: (row.source as string) || '',
              })
            }
          />
          <Button
            label="Delete"
            size="sm"
            variant="ghost"
            onClick={() => onChange(pairs.filter((_, index) => index !== Number(row.id)))}
          />
        </HStack>
      ),
    },
  ];

  function saveEdit() {
    if (!editing) return;
    onChange(
      pairs.map((pair, index) =>
        index === editing.index
          ? {
              ...pair,
              question: editing.question,
              answer: editing.answer,
              ...(editing.method ? { method: editing.method } : {}),
              ...(editing.reasoning ? { reasoning: editing.reasoning } : {}),
              ...(editing.source ? { source: editing.source } : {}),
            }
          : pair,
      ),
    );
    setEditing(null);
  }

  return (
    <VStack gap={3} width="100%">
      <HStack gap={2} hAlign="between" width="100%">
        <Heading level={2}>Sample Q&amp;As</Heading>
        <Text color="secondary" type="supporting">
          {pairs.length} shown · edit or delete before packing
        </Text>
      </HStack>

      <Table
        data={rows}
        columns={columns}
        idKey="id"
        density="compact"
        hasHover
        emptyState={<Text color="secondary">No samples left. The dataset will be topped up when you download.</Text>}
      />

      <Dialog
        isOpen={editing !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setEditing(null);
        }}
        purpose="form"
        padding={5}
        width={560}
      >
        <VStack gap={4}>
          <Heading level={3}>Edit sample</Heading>
          <TextInput
            label="Question"
            value={editing?.question ?? ''}
            onChange={(value) => setEditing((current) => (current ? { ...current, question: value } : current))}
          />
          <TextArea
            label="Answer"
            value={editing?.answer ?? ''}
            onChange={(value) => setEditing((current) => (current ? { ...current, answer: value } : current))}
            rows={6}
          />
          <HStack gap={2}>
            <Button label="Save" variant="primary" onClick={saveEdit} />
            <Button label="Cancel" variant="secondary" onClick={() => setEditing(null)} />
          </HStack>
        </VStack>
      </Dialog>
    </VStack>
  );
}
