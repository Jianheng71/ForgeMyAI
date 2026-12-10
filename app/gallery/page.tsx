import Link from 'next/link';
import { Badge } from '@astryxdesign/core/Badge';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { GalleryDemo } from '@/components/GalleryDemo';
import { galleryCards } from '@/lib/gallery';

export const runtime = 'nodejs';

export default function GalleryPage() {
  const cards = galleryCards();
  const cantocoach = cards.find((card) => card.slug === 'cantocoach');

  return (
    <VStack gap={8} paddingBlock={8} paddingInline={4} maxWidth={1120} width="100%" style={{ margin: '0 auto' }}>
      <VStack gap={3} hAlign="center">
        <Badge variant="purple" label="No Gemini key needed" />
        <Heading level={1} type="display-2" justify="center">
          Model Gallery
        </Heading>
        <Text color="secondary" justify="center" style={{ maxWidth: 760 }}>
          Five ready-made AI packs. Each one includes a 500-row training dataset, a Colab notebook, and an Ollama Modelfile. Download a ZIP and train it on a free Colab T4.
        </Text>
        <HStack gap={2} wrap="wrap">
          <Button label="Create your own" variant="primary" href="/create" />
          <Button label="How it works" variant="secondary" href="/#how-it-works" />
        </HStack>
      </VStack>

      <div className="grid w-full gap-4 lg:grid-cols-2">
        {cards.map((card) => (
          <Card key={card.slug} padding={5} elevation="low">
            <VStack gap={3} height="100%">
              <HStack gap={2} hAlign="between" width="100%" wrap="wrap">
                <HStack gap={2} vAlign="center">
                  <Text size="3xl">{card.emoji}</Text>
                  <Heading level={2}>{card.name}</Heading>
                </HStack>
                <Badge variant="neutral" label={card.baseModel} />
              </HStack>
              <Text color="secondary">{card.tagline}</Text>
              <Text type="supporting" color="secondary">{card.description}</Text>
              <HStack gap={2} wrap="wrap">
                {card.traits.map((trait) => (
                  <Badge key={trait} variant="blue" label={trait} />
                ))}
                <Badge variant="success" label={`${card.pairCount} Q&As`} />
              </HStack>
              <VStack gap={2} width="100%">
                <Text type="supporting" weight="semibold">Example chats</Text>
                {card.examples.map((example, index) => (
                  <Card key={index} padding={3} variant="muted">
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary">You: {example.user}</Text>
                      <Text type="supporting">{example.ai}</Text>
                    </VStack>
                  </Card>
                ))}
              </VStack>
              <HStack gap={2} wrap="wrap">
                <Button label="Download ZIP Pack" variant="primary" href={`/api/gallery-download?slug=${card.slug}`} />
                <Button label="Open create page" variant="ghost" href={`/create?prompt=${encodeURIComponent(card.tagline)}`} />
              </HStack>
            </VStack>
          </Card>
        ))}
      </div>

      <Divider />

      <VStack gap={3} width="100%">
        <Heading level={2}>Try CantoCoach now</Heading>
        <Text color="secondary">
          A real chat demo for the CantoCoach persona. If a real trained GGUF is connected through Ollama, it will answer as the trained model. Otherwise it uses the Coach simulation and labels it clearly.
        </Text>
        {cantocoach ? <GalleryDemo slug={cantocoach.slug} name={cantocoach.name} /> : null}
      </VStack>

      <Divider />

      <HStack gap={3} wrap="wrap" hAlign="between" width="100%" paddingBlock={2}>
        <Text color="secondary">
          Want something else? <Link href="/create" className="underline">Describe your own AI</Link>.
        </Text>
        <Button label="Back to home" variant="ghost" href="/" />
      </HStack>
    </VStack>
  );
}
