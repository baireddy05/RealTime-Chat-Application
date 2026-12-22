import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // Single React instance across every chunk and dependency tree.
  // Duplicate React copies (nested installs on some systems) null out the
  // hooks dispatcher and crash lazy chunks with
  // "Cannot read properties of null (reading 'useState')".
  resolve: {
    dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'scheduler'],
  },
  build: {
    sourcemap: false,
    cssCodeSplit: true,
    chunkSizeWarningLimit: 1000,
    reportCompressedSize: false,
    assetsInlineLimit: 4096,
    // Keep shared runtime code out of lazy features like the emoji picker.
    // Let the bundler follow dynamic imports for feature-specific libraries.
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: "vendor-react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "vendor-icons", test: /node_modules[\\/]lucide-react[\\/]/ },
          ],
        },
      },
    },
  },
})
