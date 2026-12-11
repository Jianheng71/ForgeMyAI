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

const pillars = [
  { number: '1', title: 'ONE LOCAL AI', body: 'Lives on your computer, not on our cloud. Double-click, works offline.' },
  { number: '2', title: 'ONE JOB', body: 'Does one redundant job only. Shop Bot only answers shop. Tutor Bot only tutors. Specialist, not generalist.' },
  { number: '3', title: 'PRECISELY', body: 'Knows your price, your style, your rules. Not approximate. Exact. Trained on your knowledge, checked by Critic, remembers via Memory Vault.' },
];

const jobs = [
  'Answer shop questions',
  'Answer student questions',
  'Write captions',
  'Summarize reports',
  'Coach gym form',
];

export default function LandingPage() {
  return (
    <VStack gap={10} paddingBlock={8} paddingInline={4} maxWidth={1120} width="100%" style={{ margin: '0 auto' }}>
      <VStack gap={5} hAlign="center" paddingBlock={8} width="100%">
        <Badge variant="purple" label="Specialist, not generalist" />
        <Heading level={1} type="display-1" justify="center" textWrap="balance">
          One Local AI. One Job. Precisely.
        </Heading>
        <Text type="large" color="secondary" justify="center" textWrap="balance" style={{ maxWidth: 820 }}>
          ForgeMyAI makes one independent local bot app that does ONE redundant job precisely for you. On your computer. Offline. Worried about high subscription fees for Grok or other bots? This tackles that problem.
        </Text>
        <HStack gap={2} wrap="wrap">
          <Button label="Build My One-Job Bot" variant="primary" size="lg" href="/create" />
          <Button label="Browse Gallery" variant="secondary" size="lg" href="/gallery" />
        </HStack>
        <DownloadCounter />
      </VStack>

      <Card padding={5} variant="muted">
        <VStack gap={2} hAlign="center">
          <Heading level={3} justify="center">Teach how to fish, not give a fish.</Heading>
          <Text color="secondary" justify="center" style={{ maxWidth: 820 }}>
            Give a man a fish, feed him for a day. Teach him how to fish, feed him for a lifetime. ForgeMyAI teaches your local AI HOW TO FISH, not just gives it answers.
          </Text>
        </VStack>
      </Card>

      <VStack gap={4} width="100%">
        <Heading level={2} justify="center">Three pillars</Heading>
        <div className="grid w-full gap-4 md:grid-cols-3">
          {pillars.map((p) => (
            <Card key={p.number} padding={5} elevation="low">
              <VStack gap={2}>
                <Badge variant="info" label={`Pillar ${p.number}`} />
                <Heading level={3}>{p.title}</Heading>
                <Text color="secondary">{p.body}</Text>
              </VStack>
            </Card>
          ))}
        </div>
      </VStack>

      <VStack gap={4} width="100%">
        <Heading level={2} justify="center">Big cloud AI vs your one-job local AI</Heading>
        <div className="grid w-full gap-4 md:grid-cols-2">
          <Card padding={5} variant="muted">
            <VStack gap={2}>
              <Badge variant="neutral" label="Grok / Gemini" />
              <Heading level={3}>One big AI, does everything approximately</Heading>
              <Text color="secondary">Cloud. $20/month rent. Forgets you.</Text>
            </VStack>
          </Card>
          <Card padding={5} elevation="low">
            <VStack gap={2}>
              <Badge variant="success" label="ForgeMyAI" />
              <Heading level={3}>One small local AI, does one job precisely</Heading>
              <Text color="secondary">Local. No monthly subscription fee. Remembers you.</Text>
            </VStack>
          </Card>
        </div>
      </VStack>

      <VStack gap={4} width="100%">
        <HStack gap={2} hAlign="center" wrap="wrap">
          <Heading level={2} justify="center">PRO: Train on High-Star GitHub Repos</Heading>
          <Badge variant="purple" label="Try Free - Waitlist" />
        </HStack>
        <Text color="secondary" justify="center" style={{ maxWidth: 860, margin: '0 auto' }}>
          You tell what you want, we find top repos (100k+ stars), teach your local AI from real code, not
          hallucination.
        </Text>
        <div className="grid w-full gap-4 md:grid-cols-2">
          <Card padding={5} variant="muted">
            <VStack gap={2}>
              <Badge variant="neutral" label="Free" />
              <Heading level={3}>Coach brain only</Heading>
              <Text color="secondary">Your knowledge + the Coach. Same one-job bot as v3.2, no GitHub.</Text>
            </VStack>
          </Card>
          <Card padding={5} elevation="low">
            <VStack gap={2}>
              <Badge variant="info" label="PRO" />
              <Heading level={3}>Coach + Best GitHub Repos + Real Code Examples</Heading>
              <Text color="secondary">
                Search high-star repos, pick the ones you trust, and train on real READMEs. Every answer cites
                its source, and the Quality Gate rejects invented code.
              </Text>
              <HStack gap={2} wrap="wrap">
                <Button label="PRO - Try Free - Join Waitlist for Launch" variant="primary" href="/create" />
              </HStack>
            </VStack>
          </Card>
        </div>
      </VStack>

      <VStack gap={4} width="100%">
        <Heading level={2} justify="center">What is ONE job?</Heading>
        <Card padding={5} variant="muted">
          <VStack gap={3}>
            <Text color="secondary">Examples: Answer shop questions, Answer student questions, Write captions, Summarize reports, Coach gym form. Pick ONE.</Text>
            <HStack gap={2} wrap="wrap">
              {jobs.map((j) => (
                <Badge key={j} variant="neutral" label={j} />
              ))}
            </HStack>
            <HStack gap={2}>
              <Button label="Pick my one job" variant="primary" href="/create" />
            </HStack>
          </VStack>
        </Card>
      </VStack>

      <Divider />

      <VStack gap={3} hAlign="center" paddingBlock={6}>
        <Heading level={2} justify="center">One Local AI. One Job. Precisely.</Heading>
        <Text color="secondary" justify="center">No monthly subscription fee. No login. No cloud lock-in.</Text>
        <Button label="Build My One-Job Bot" variant="primary" size="lg" href="/create" />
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
