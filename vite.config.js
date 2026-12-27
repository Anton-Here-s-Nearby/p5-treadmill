import { defineConfig } from 'vite'
import p5Lessons from './vite-plugin-p5-lessons.js';


// https://vite.dev/config/
export default defineConfig({
  server: { port: 5173, strictPort: true },
  devtools: {
    // Remove this `apply` property to enable devtools for build as well
    apply: 'serve',
  },
  plugins: [p5Lessons()] // уроки лежат в папке lessons/
})
