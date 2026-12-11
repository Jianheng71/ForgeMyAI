import type { Metadata } from 'next';
import './globals.css';
import { Button } from '@astryxdesign/core/Button';
import { Badge } from '@astryxdesign/core/Badge';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '@/astryx-themes';

export const metadata: Metadata = {
  title: 'ForgeMyAI - Build your own AI',
  description:
    'Describe your AI, let the Coach build a training dataset, then train your own small model in Colab and download it as a ZIP.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Theme theme={themes[defaultThemeSlug]}>
          <VStack gap={0} width="100%" minHeight="100vh">
            <HStack gap={3} hAlign="between" vAlign="center" width="100%" paddingInline={4} paddingBlock={3} wrap="wrap">
              <HStack gap={2} vAlign="center">
                <a href="/" style={{ textDecoration: 'none', color: 'inherit' }}>
                  <HStack gap={1} vAlign="center">
                    <Text weight="semibold">ForgeMyAI</Text>
                    <Badge variant="info" label="v2" />
                  </HStack>
                </a>
                <Button label="Gallery" variant="ghost" size="sm" href="/gallery" />
                <Button label="Create" variant="ghost" size="sm" href="/create" />
                <Button label="My AIs" variant="ghost" size="sm" href="/my-ais" />
              </HStack>
              <Button
                label="Star on GitHub"
                variant="secondary"
                size="sm"
                href="https://github.com/Jianheng71/ForgeMyAI"
                target="_blank"
                rel="noopener noreferrer"
              />
            </HStack>
            <VStack gap={0} width="100%" style={{ flex: 1 }}>
              {children}
            </VStack>
            <HStack gap={2} hAlign="center" width="100%" paddingInline={4} paddingBlock={4} wrap="wrap">
              <Text type="supporting" color="secondary" justify="center">
                Built with Astryx + AI Coach + Qwen Trainee
              </Text>
            </HStack>
          </VStack>
        </Theme>
      </body>
    </html>
  );
}
