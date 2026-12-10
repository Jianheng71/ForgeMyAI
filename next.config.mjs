/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: import.meta.dirname,
  // Keep templates and gallery datasets in serverless bundles.
  outputFileTracingIncludes: {
    '/api/download': ['./lib/templates/**/*'],
    '/api/colab': ['./lib/templates/**/*'],
    '/api/gallery-download': ['./lib/templates/**/*', './data/gallery/**/*'],
    '/api/gallery-chat': ['./data/gallery/**/*'],
    '/gallery': ['./data/gallery/**/*'],
  },
};

export default nextConfig;
