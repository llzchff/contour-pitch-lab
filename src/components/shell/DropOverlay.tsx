import { useEffect, useRef, useState } from 'react';

import { fileFromDataTransfer, openAnyFile } from '../../services/filePicker';

/** Window-wide drop target so a new take can be dropped onto any part of the app. */
export function DropOverlay() {
  const [active, setActive] = useState(false);
  const depth = useRef(0);

  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current++;
      setActive(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setActive(false);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setActive(false);
      const f = fileFromDataTransfer(e.dataTransfer);
      if (f) void openAnyFile(f);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  if (!active) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-obsidian/70 backdrop-blur-[2px]">
      <div className="rounded-xl border border-dashed border-contour bg-panel/90 px-8 py-6 text-center shadow-[0_0_0_6px_rgb(56_189_248/0.08)]">
        <div className="text-[16px] font-semibold text-ink">Drop to analyze</div>
        <div className="mt-1 text-[12px] text-ink-3">WAV · MP3 · FLAC · M4A or a .contour.json project, processed locally</div>
      </div>
    </div>
  );
}
