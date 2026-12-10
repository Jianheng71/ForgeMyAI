/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingRoot: import.meta.dirname,
  // Keep the plain-text templates in the serverless bundle for the API routes.
  outputFileTracingIncludes: {
    '/api/download': ['./lib/templates/**/*'],
    '/api/colab': ['./lib/templates/**/*'],
  },
};

export default nextConfig;
