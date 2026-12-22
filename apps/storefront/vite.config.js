import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Loja publicada cota o frete no servidor de produção (endereço público). Vazio desliga.
  if (mode === 'production') process.env.VITE_SHIPPING_API_URL ??= 'https://galeria-ramazzoni.onrender.com';
  // Origem do Supabase (pública por natureza) liberada na CSP apenas para leitura do catálogo e das fotos.
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const origins = [env.VITE_SUPABASE_URL, env.VITE_SHIPPING_API_URL]
    .map((v) => v?.replace(/\/+$/, '') ?? '').filter((v) => /^https?:\/\/[^\s/;]+$/.test(v));
  const extra = origins.map((v) => ` ${v}`).join('');
  return {
  publicDir: 'public',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    fs: {
      strict: true,
      deny: ['.env', '.env.*', '**/references/**', '**/Fotos/**'],
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
    headers: {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy-Report-Only':
        `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:${extra}; font-src 'self'; connect-src 'self'${extra} https://viacep.com.br; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules/gsap')) return 'gsap';
          return undefined;
        },
      },
    },
  },
  };
});
