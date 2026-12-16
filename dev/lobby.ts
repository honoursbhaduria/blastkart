// Dev bench for the team waiting lobby.  ?size=4&map=harbor&bots=1&pick=1
import '../src/brand/fonts';
import '../src/style.css';
import { openTeamLobby } from '../src/ui/lobby';

const q = new URLSearchParams(location.search);
const w = window as unknown as { __events: string[]; __lobby: unknown };
w.__events = [];
const t0 = performance.now();
const lobby = openTeamLobby(document.body, {
  teamSize: Number(q.get('size') ?? 4),
  playerName: q.get('name') ?? 'Honours',
  playerLook: { paint: '#e8471c', number: 27 },
  mapId: q.get('map') ?? 'harbor',
  bots: q.get('bots') !== '0',
  autoReadyMs: q.get('auto') ? Number(q.get('auto')) : undefined,
  onTeamSize: q.get('pick') ? (n) => w.__events.push(`size ${n}`) : undefined,
  onReady: () => {
    w.__events.push(`ready ${Math.round(performance.now() - t0)}`);
    lobby.close();
  },
  onLeave: () => {
    w.__events.push('leave');
    lobby.close();
  },
});
w.__lobby = lobby;
