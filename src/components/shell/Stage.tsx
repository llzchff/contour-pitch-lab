import { closeSession } from '../../services/session';
import { openFilePicker } from '../../services/filePicker';
import { useStudio } from '../../state/store';
import { PianoRoll } from '../roll/PianoRoll';
import { HistoryButtons, RollToolbar, ViewTabs } from '../roll/RollToolbar';
import { SummaryView } from '../summary/SummaryView';
import { AnalysisProgress } from '../upload/AnalysisProgress';
import { Dropzone } from '../upload/Dropzone';
import { LiveView } from '../live/LiveView';
import { Button } from '../ui/controls';
import { AlertIcon } from '../ui/icons';

function ErrorCard({ message }: { message: string }) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="w-full max-w-[480px] rounded-xl border border-alert/30 bg-panel p-6">
        <div className="flex items-center gap-2 text-alert">
          <AlertIcon size={16} />
          <span className="text-[14px] font-semibold">Couldn't analyze this file</span>
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{message}</p>
        <div className="mt-5 flex gap-2">
          <Button variant="primary" onClick={() => openFilePicker()}>
            Choose another file
          </Button>
          <Button variant="subtle" onClick={closeSession}>
            Dismiss
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Central stage: upload → progress → piano roll (or the analysis summary), or the live mic view. */
export function Stage() {
  const status = useStudio((s) => s.status);
  const result = useStudio((s) => s.result);
  const error = useStudio((s) => s.error);
  const view = useStudio((s) => s.view);

  let body: React.ReactNode;
  if (view === 'live') body = <LiveView />;
  else if (status === 'loading' || status === 'analyzing') body = <AnalysisProgress />;
  else if (status === 'error') body = <ErrorCard message={error ?? 'Unknown error'} />;
  else if (status === 'ready' && result && view === 'roll')
    body = (
      <div className="flex h-full flex-col">
        <RollToolbar />
        <div className="min-h-0 flex-1">
          <PianoRoll />
        </div>
      </div>
    );
  else if (status === 'ready' && result)
    body = (
      <div className="flex h-full flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
          <ViewTabs />
          <div className="mx-1 h-5 w-px bg-line" />
          <HistoryButtons />
        </div>
        <div className="min-h-0 flex-1">
          <SummaryView />
        </div>
      </div>
    );
  else body = <Dropzone />;

  return <main className="stage-grid relative min-w-0 flex-1 overflow-hidden">{body}</main>;
}
