import { useStore } from './store';
import { ContextMenu, ConnectionBanner, DragLayer, formatOutage, HandBar, NumberPromptDialog, Preview, SeatRequests, Toasts, TopBar, useOutageSeconds } from './ui/Hud';
import { Home, Room } from './ui/Lobby';
import { HelpOverlay, LogPanel, PlanarPanel, ZoneViewer } from './ui/Panels';
import { TokenPanel } from './ui/TokenPanel';
import { Table } from './ui/Table';
import { DiceOverlay, RollWatcher } from './ui/Dice';
import { DieGhost } from './ui/BoardDice';
import { SettingsPanel } from './ui/Settings';
import { Glossary } from './ui/Glossary';
import { TableFlipBanner, TableFlipWatcher, TurnSoundWatcher } from './ui/TableFlip';
import { useHotkeys } from './ui/hotkeys';
import { BotNotice } from './ui/BotUi';
import { MobileHand, MobileMenu, MobileTools, MobileTopBar, PlayerSheet, SelectionBar } from './ui/Mobile';
import { useTouchGestures, useWakeLock } from './ui/touch';
import { useMobile } from './mobile';
import logo from './assets/logo.webp';

export function App() {
  const role = useStore((s) => s.role);
  const phase = useStore((s) => s.game?.phase);
  const status = useStore((s) => s.status);
  const statusMsg = useStore((s) => s.statusMsg);
  const mobile = useMobile();

  let body;
  if (role === 'none') body = <Home />;
  else if (!phase) body = <Connecting status={status} message={statusMsg} />;
  else if (phase === 'lobby') body = <Room />;
  else body = <GameScreen />;

  return (
    <>
      {body}
      <ConnectionBanner />
      <SeatRequests />
      {mobile ? <MobileMenu /> : <ContextMenu />}
      <NumberPromptDialog />
      <SettingsPanel />
      <Glossary />
      <Toasts />
    </>
  );
}

function Connecting({ status, message }: { status: string; message: string | null }) {
  const leave = useStore((s) => s.leave);
  const outage = useOutageSeconds();
  return (
    <div className="connecting">
      <div className="lantern waiting">
        <img src={logo} alt="" width={148} height={148} />
      </div>
      <p>{message ?? (status === 'reconnecting' ? 'Reconnecting…' : 'Connecting to the table…')}</p>
      {outage !== null && outage >= 5 && <p className="muted small">Still trying… {formatOutage(outage)}</p>}
      <button onClick={leave}>Cancel</button>
    </div>
  );
}

function GameScreen() {
  useHotkeys();
  useTouchGestures();
  useWakeLock();
  const mobile = useMobile();
  const flipping = useStore((s) => !!s.flipFx);
  const spectating = useStore((s) => s.spectating);
  return (
    <div className={`game${spectating ? ' spectating' : ''}`}>
      {mobile ? <MobileTopBar /> : <TopBar />}
      <div className="game-main">
        <div className={`table-wrap${flipping ? ' shaking' : ''}`}>
          <Table />
          {mobile ? <SelectionBar /> : <HandBar />}
          <PlanarPanel />
          <ZoneViewer />
          <DiceOverlay />
          <DieGhost />
          <TableFlipBanner />
          <BotNotice compact />
          {!mobile && <Preview />}
        </div>
        <TokenPanel />
        <LogPanel />
      </div>
      {mobile && (
        <>
          <MobileHand />
          <MobileTools />
          <PlayerSheet />
        </>
      )}
      <RollWatcher />
      <TableFlipWatcher />
      <TurnSoundWatcher />
      <DragLayer />
      <HelpOverlay />
    </div>
  );
}
