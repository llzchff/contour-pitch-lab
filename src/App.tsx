import { ModalHost } from './components/overlays/ModalHost';
import { Toasts } from './components/overlays/Toasts';
import { DropOverlay } from './components/shell/DropOverlay';
import { Inspector } from './components/shell/Inspector';
import { Minimap } from './components/shell/Minimap';
import { Stage } from './components/shell/Stage';
import { TransportBar } from './components/shell/TransportBar';
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts';
import { useUnsavedGuard } from './hooks/useUnsavedGuard';

export default function App() {
  useGlobalShortcuts();
  useUnsavedGuard();
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-obsidian text-ink">
      <TransportBar />
      <div className="flex min-h-0 flex-1">
        <Stage />
        <Inspector />
      </div>
      <Minimap />
      <DropOverlay />
      <Toasts />
      <ModalHost />
    </div>
  );
}
