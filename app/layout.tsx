import type { Metadata } from 'next';
import './globals.css';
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
        <Theme theme={themes[defaultThemeSlug]}>{children}</Theme>
      </body>
    </html>
  );
}
