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
  {
    number: '1',
    title: 'Describe your AI',
    body: 'One sentence is enough. "A gym coach who roasts my excuses" or "an Italian chef" - any idea works.',
  },
  {
    number: '2',
    title: 'The Coach makes your dataset',
    body: 'The Coach designs the persona, writes the system prompt, and generates 500 training Q&As.',
  },
  {
    number: '3',
    title: 'Train in Colab, download ZIP',
    body: 'Run the one-click notebook on a free T4, then install your model with Ollama.',
  },
];

const examples = [
  {
    title: 'Cantonese Tutor',
    emoji: '🫖',
    prompt: 'Make me a Hong Kong Cantonese tutor, funny, roasts me when I am lazy.',
  },
  {
    title: 'Coding Interview Coach',
    emoji: '💻',
    prompt: 'A strict coding interview coach who grills me on algorithms and calls out hand-waving.',
  },
  {
    title: 'Anime Storyteller',
    emoji: '🌸',
    prompt: 'An anime storyteller who writes dramatic short scenes with cliffhangers.',
  },
];

const screenshots = [
  {
    step: '1. Type a prompt',
    title: 'Describe the AI you want',
    body: '"Make me a Hong Kong Cantonese tutor, funny, roasts me when I\'m lazy." Pick a base model and hit generate.',
    tone: 'muted' as const,
  },
  {
    step: '2. Get 500 Q&As',
    title: 'The Coach writes your dataset',
    body: 'You get a persona, a system prompt, and 500 training Q&As you can review before training.',
    tone: 'default' as const,
  },
  {
    step: '3. Train in Colab',
    title: 'Run the notebook, keep the model',
    body: 'Open the notebook on a free T4 GPU, run all cells, download the GGUF, and chat with Ollama locally.',
    tone: 'muted' as const,
  },
];

export default function LandingPage() {
  return (
    <VStack gap={10} paddingBlock={8} paddingInline={4} maxWidth={1120} width="100%" style={{ margin: '0 auto' }}>
      <VStack gap={5} hAlign="center" paddingBlock={8} width="100%">
        <Badge variant="purple" label="Knowledge distillation, without the PhD" />
        <Heading level={1} type="display-1" justify="center" textWrap="balance">
          Build Your Own AI in 30 Mins.
        </Heading>
        <Text type="large" color="secondary" justify="center" textWrap="balance">
          No code. Own it forever.
        </Text>
        <Text justify="center" textWrap="balance" style={{ maxWidth: 680 }}>
          Describe the AI you want. A big cloud Coach writes the persona and 500 training examples,
          then your small open-source Trainee learns from it in Colab. You keep the model.
        </Text>
        <Text color="secondary" justify="center" type="supporting">
          BYOK: bring your own key — Gemini, OpenAI, Claude, DeepSeek, OpenRouter, or any OpenAI-compatible API. We never see it.
        </Text>
        <HStack gap={2} wrap="wrap">
          <Button label="Create My AI" variant="primary" size="lg" href="/create" />
          <Button label="Browse Gallery" variant="secondary" size="lg" href="/gallery" />
          <Button label="See how it works" variant="ghost" size="lg" href="#how-it-works" />
        </HStack>
        <DownloadCounter />
      </VStack>

      <VStack gap={4} width="100%" id="how-it-works">
        <Heading level={2} justify="center">
          Three steps. One afternoon.
        </Heading>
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
        <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
          <VStack gap={1}>
            <Heading level={2}>How it works (30 seconds)</Heading>
            <Text color="secondary">A quick look at the real flow, from prompt to trained model.</Text>
          </VStack>
          <Badge variant="neutral" label="Video coming soon" />
        </HStack>
        <div className="grid w-full gap-4 md:grid-cols-3">
          {screenshots.map((shot) => (
            <Card key={shot.step} padding={5} variant={shot.tone}>
              <VStack gap={3}>
                <Badge variant="purple" label={shot.step} />
                <div className="w-full rounded-lg border border-neutral-200 bg-white p-4">
                  <VStack gap={2}>
                    <div className="h-2 w-24 rounded bg-neutral-200" />
                    <div className="h-2 w-full rounded bg-neutral-100" />
                    <div className="h-2 w-5/6 rounded bg-neutral-100" />
                    <div className="h-16 w-full rounded bg-neutral-50" />
                    <div className="h-8 w-28 rounded bg-neutral-900" />
                  </VStack>
                </div>
                <Heading level={3}>{shot.title}</Heading>
                <Text color="secondary">{shot.body}</Text>
              </VStack>
            </Card>
          ))}
        </div>
        <Card padding={4} variant="muted">
          <HStack gap={2} wrap="wrap" hAlign="between" width="100%">
            <Text color="secondary">Want the full proof? See the real training run and before/after answers.</Text>
            <Button label="Read training test" variant="ghost" href="https://github.com/Jianheng71/ForgeMyAI/blob/main/TRAINING-TEST.md" target="_blank" rel="noopener noreferrer" />
          </HStack>
        </Card>
      </VStack>

      <VStack gap={4} width="100%">
        <Heading level={2} justify="center">
          Start from an idea people love
        </Heading>
        <div className="grid w-full gap-4 md:grid-cols-3">
          {examples.map((example) => (
            <Card key={example.title} padding={5} variant="muted">
              <VStack gap={3}>
                <Text size="3xl">{example.emoji}</Text>
                <Heading level={3}>{example.title}</Heading>
                <Text color="secondary">&ldquo;{example.prompt}&rdquo;</Text>
                <Button
                  label="Try this idea"
                  variant="ghost"
                  href={`/create?prompt=${encodeURIComponent(example.prompt)}`}
                />
              </VStack>
            </Card>
          ))}
        </div>
      </VStack>

      <Divider />

      <VStack gap={3} hAlign="center" paddingBlock={6}>
        <Heading level={2} justify="center">
          Your model. Your machine. Your rules.
        </Heading>
        <Text color="secondary" justify="center">
          No login, no subscription, no GPU required today. Just a prompt and a Colab tab.
        </Text>
        <HStack gap={2} wrap="wrap">
          <Button label="Create My AI" variant="primary" size="lg" href="/create" />
          <Button label="Browse Gallery" variant="secondary" size="lg" href="/gallery" />
        </HStack>
      </VStack>

      <Divider />

      <HStack gap={3} wrap="wrap" hAlign="between" width="100%" paddingBlock={2}>
        <Text color="secondary">
          ForgeMyAI · <Link href="/" className="underline">Home</Link> · <Link href="/gallery" className="underline">Gallery</Link> · Built for people who want to own their AI.
        </Text>
        <Button
          label="Deploy to Vercel"
          variant="ghost"
          size="sm"
          href="https://vercel.com/new"
          target="_blank"
          rel="noopener noreferrer"
        />
      </HStack>
    </VStack>
  );
}
