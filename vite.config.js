import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { validateBuildEnvironment } from './scripts/build-environment.js'

export default defineConfig(({ command }) => {
  if (command === 'build') validateBuildEnvironment()

  return {
    plugins: [
      react(),
      tailwindcss(),
    ],
  }
})