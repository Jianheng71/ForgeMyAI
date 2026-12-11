import Link from 'next/link';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { DownloadCounter } from '@/components/DownloadCounter';

const steps = [
  { number: '1', title: 'Pick the redundant job', body: 'Choose a template: customer questions, student questions, captions, reports, coaching — or your own.' },
  { number: '2', title: 'Paste the boring stuff you repeat', body: 'Menu, FAQs, notes, templates. The Coach turns it into a worker bot that does the job.' },
  { number: '3', title: 'Download your Bot App', body: 'Get a local app that does the job on your computer. Train the full model in Colab when ready.' },
];

const jobs = [
  { title: 'Shop Bot', emoji: '🧋', job: 'Answering customer questions', prompt: 'Answer my bubble tea shop questions: price, menu, delivery, opening hours, and ingredients.' },
  { title: 'Tutor Bot', emoji: '📚', job: 'Answering student questions', prompt: "Answer my students' DSE math questions with clear step-by-step explanations." },
  { title: 'Creator Bot', emoji: '✍️', job: 'Writing captions and emails', prompt: 'Write IG captions for my cafe in my style. Keep them short, warm, and on-brand.' },
];

export default function LandingPage() {
  return (
    <VStack gap={10} paddingBlock={8} paddingInline={4} maxWidth={1120} width="100%" style={{ margin: '0 auto' }}>
      <VStack gap={5} hAlign="center" paddingBlock={8} width="100%">
        <Badge variant="purple" label="A worker bot, not another chatbot" />
        <Heading level={1} type="display-1" justify="center" textWrap="balance">
          Replace Your Redundant Work With Your Own Local Bot App.
        </Heading>
        <Text type="large" color="secondary" justify="center" textWrap="balance">
          Every bot does ONE boring job for you. On your computer. Offline. Yours forever.
        </Text>
        <Text justify="center" textWrap="balance" style={{ maxWidth: 760 }}>
          Tell it the job you repeat — answering the same customer questions, writing the same captions, summarizing the same reports.
          ForgeMyAI builds a bot app that does it for you. No code. No cloud rent.
        </Text>
        <HStack gap={2} wrap="wrap">
          <Button label="Replace My Redundant Work" variant="primary" size="lg" href="/create" />
          <Button label="Browse Gallery" variant="secondary" size="lg" href="/gallery" />
        </HStack>
        <DownloadCounter />
      </VStack>

      <VStack gap={4} width="100%">
        <Heading level={2} justify="center">Grok does it on their cloud. You own it on your computer.</Heading>
        <div className="grid w-full gap-4 md:grid-cols-2">
          <Card padding={5} variant="muted">
            <VStack gap={2}>
              <Badge variant="neutral" label="Grok.com" />
              <Heading level={3}>Replaces redundant work on their cloud</Heading>
              <Text color="secondary">Rent it. Needs internet. Lives on their servers. They own the platform.</Text>
            </VStack>
          </Card>
          <Card padding={5} elevation="low">
            <VStack gap={2}>
              <Badge variant="success" label="ForgeMyAI" />
              <Heading level={3}>Replaces redundant work on your computer</Heading>
              <Text color="secondary">Own it. Works offline. Independent bot app. Your data, your model, your rules.</Text>
            </VStack>
          </Card>
        </div>
      </VStack>

      <VStack gap={4} width="100%" id="how-it-works">
        <Heading level={2} justify="center">Three steps. One boring job gone.</Heading>
        <div className="grid w-full gap-4 md:grid-cols-3">
          {steps.map((step) => (
            <Card key={step.number} padding={5} elevation="low">
              <VStack gap={2}>
                <Badge variant="info" label={`Step ${step.number}`} />
                <Heading level={3}>{step.title}</Heading>
                <Text color="secondary">{step.body}</Text>
              </VStack>
            </Card>
          ))}
        </div>
      </VStack>

      <VStack gap={4} width="100%">
        <Heading level={2} justify="center">What redundant work can it replace?</Heading>
        <div className="grid w-full gap-4 md:grid-cols-3">
          {jobs.map((example) => (
            <Card key={example.title} padding={5} variant="muted">
              <VStack gap={3}>
                <Text size="3xl">{example.emoji}</Text>
                <Heading level={3}>{example.title}</Heading>
                <Text color="secondary">Replaces: {example.job}</Text>
                <Text color="secondary">&ldquo;{example.prompt}&rdquo;</Text>
                <Button label="Try this job" variant="ghost" href={`/create?prompt=${encodeURIComponent(example.prompt)}&job=${encodeURIComponent(example.job)}`} />
              </VStack>
            </Card>
          ))}
        </div>
      </VStack>

      <Divider />

      <VStack gap={3} hAlign="center" paddingBlock={6}>
        <Heading level={2} justify="center">Your bot. Your computer. Your rules.</Heading>
        <Text color="secondary" justify="center">No login, no subscription, no cloud lock-in. Just a job you never want to repeat again.</Text>
        <Button label="Replace My Redundant Work" variant="primary" size="lg" href="/create" />
      </VStack>

      <Divider />

      <HStack gap={3} wrap="wrap" hAlign="between" width="100%" paddingBlock={2}>
        <Text color="secondary">
          ForgeMyAI · <Link href="/" className="underline">Home</Link> · <Link href="/gallery" className="underline">Gallery</Link> · <Link href="/my-ais" className="underline">My Bots</Link>
        </Text>
        <Button label="Deploy to Vercel" variant="ghost" size="sm" href="https://vercel.com/new" target="_blank" rel="noopener noreferrer" />
      </HStack>
    </VStack>
  );
}
