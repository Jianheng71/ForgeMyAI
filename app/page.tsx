import Link from 'next/link';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';

const steps = [
  {
    number: '1',
    title: 'Describe your AI',
    body: 'One sentence is enough. "A Cantonese tutor who roasts me" is a complete brief.',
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
        <HStack gap={2} wrap="wrap">
          <Button label="Create My AI" variant="primary" size="lg" href="/create" />
          <Button label="See how it works" variant="secondary" size="lg" href="#how-it-works" />
        </HStack>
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
        <Button label="Create My AI" variant="primary" size="lg" href="/create" />
      </VStack>

      <Divider />

      <HStack gap={3} wrap="wrap" hAlign="between" width="100%" paddingBlock={2}>
        <Text color="secondary">
          ForgeMyAI · <Link href="/" className="underline">Home</Link> · Built for people who want to own their AI.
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
