import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// BOARD_BASE: 公開する場所の基準パス。Cloudflare Pages は "/"（既定）、
// WipeScope の GitHub Pages に載せるときは "/WipeScope/board/"（../tools/build_board.sh が指定）
export default defineConfig({
  base: process.env.BOARD_BASE || '/',
  plugins: [react()],
});
