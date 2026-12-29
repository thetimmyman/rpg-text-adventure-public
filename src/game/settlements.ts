/**
 * Permanent home hub (The Grace Table) and travel-graph regional supply/hearsay
 * propagation (Lane 5 L5-4, Decision D-04).
 *
 * Design invariants:
 *   - Qualitative settlement states only (zero numeric prosperity bars).
 *   - Zero omniscient leaks: changes at Ashford Bridgehead propagate to The Grace
 *     Table strictly via carrier hearsay once `daysElapsed >= travelDaysBetween(...)`
 *     over unblocked travel-graph links.
 *   - Adopted Grace Table canon cast (`Iri Fen` singular "they", `Kettle`, `Neris Cinder`)
 *     is active by default; explicit `provisionalCast: false` remains available only
 *     as a legacy fallback for older saves that still carry `grace-table-keeper`.
 *   - Pure module: zero DB, React, or model imports.
 */
import { OFFSCREEN_FACT, travelDaysBetween, type TravelGraph } from './autonomy';
import type { CampaignState, CharacterDef, SettlementState } from './schema';

export interface GraceTableHub {
  settlement: SettlementState;
  keeper: CharacterDef;
  residents: CharacterDef[];
  provisionalCast: boolean;
}

/**
 * Construct The Grace Table 5-slot home hub:
 *   1. hearth-table   (warm common table & soup kettle)
 *   2. notice-rail    (road notices & carrier slips)
 *   3. repair-shed    (pack & gear repair bench)
 *   4. map-alcove     (Tovin's chart wall)
 *   5. guest-bunks    (quiet upstairs lodging & dry store)
 */
export function createGraceTableHub(opts: { provisionalCast?: boolean } = {}): GraceTableHub {
  const provisionalCast = opts.provisionalCast ?? true;
  const settlement: SettlementState = {
    id: 'grace-table',
    name: 'The Grace Table',
    localStanding: 'welcoming',
    tradeLink: 'foot-only',
    menuTag: 'plain',
    facilities: {
      'hearth-table': {
        id: 'hearth-table',
        name: 'Common Hearth Table',
        status: 'established',
        note: 'Long cedar table where roadfolk trade soup and dry socks without faction banners.',
      },
      'notice-rail': {
        id: 'notice-rail',
        name: 'Crossroads Notice Rail',
        status: 'established',
        note: 'Pinned road slips dated by whichever carter carried them in.',
      },
      'repair-shed': {
        id: 'repair-shed',
        name: 'Wayfarer Repair Shed',
        status: 'partial',
        note: 'Dry timber roof with space for proper joinery irons.',
      },
      'map-alcove': {
        id: 'map-alcove',
        name: 'Valley Chart Alcove',
        status: 'planned',
        note: 'Blank plaster wall beside a bright window waiting for surveyed sheets.',
      },
      'guest-bunks': {
        id: 'guest-bunks',
        name: 'Upstairs Bunks & Pantry',
        status: 'established',
        note: 'Clean straw mattresses and dry rafters for travellers of any road.',
      },
    },
    notices: [
      {
        id: 'grace-table-house-rule',
        author: provisionalCast ? 'iri' : 'grace-table-keeper',
        text: 'Leave faction banners rolled at the door; warm broth waits for anyone who keeps peace indoors.',
        turn: 0,
      },
    ],
    upkeepQueue: [
      { id: 'hearth-kindling', label: 'Split dry kindling for the common hearth', done: false },
      { id: 'sort-road-slips', label: 'Pin fresh road notices in date order', done: false },
    ],
  };

  const keeper: CharacterDef = provisionalCast
    ? {
        id: 'iri',
        name: 'Iri Fen',
        role: 'keeper of The Grace Table',
        description: 'Steady-eyed innkeeper behind the cedar bar of The Grace Table; they listen carefully and keep the hearth neutral for every roadfarer.',
        aliases: ['iri', 'iri fen', 'innkeeper', 'keeper'],
        voice: 'Warm, unhurried, practical, never prying into patron allegiances.',
        recurring: true,
        values: ['neutral hearth', 'honest hospitality', 'plain speech'],
        boundaries: [
          { id: 'no-banners-indoors', summary: 'Refuses violence or faction coercion inside the common room.', onCross: 'refuse' },
        ],
        ambientReplies: [
          { text: 'Iri Fen slides a warm stoneware mug down the cedar rail. They nod once. "Eat first, and tell the road\'s news when you are dry."' },
        ],
      }
    : {
        id: 'grace-table-keeper',
        name: 'the Grace Table innkeeper',
        role: 'keeper of The Grace Table',
        description: 'A weather-seasoned innkeeper wiping stoneware mugs behind the cedar rail, welcoming travellers of every path without asking whose banners they saw on the road.',
        aliases: ['innkeeper', 'keeper', 'host'],
        voice: 'Warm, unhurried, practical.',
        recurring: true,
        values: ['neutral hearth', 'plain hospitality'],
        boundaries: [
          { id: 'no-banners-indoors', summary: 'Refuses violence or coercion inside the common room.', onCross: 'refuse' },
        ],
        ambientReplies: [
          { text: 'The Grace Table innkeeper ladles warm broth into an earthenware bowl. "Sit by the stove; every road dries out eventually."' },
        ],
      };

  const residents: CharacterDef[] = provisionalCast
    ? [
        keeper,
        {
          id: 'kettle',
          name: 'Kettle',
          role: 'baker of the Wandering Hearth',
          description: 'Knee-high furnace fiend with a round iron body, amber eyes, twin chimney stacks and a flour-dusted burgundy apron, trading grain and sharing evening soup on market days.',
          aliases: ['kettle', 'baker'],
          voice: 'Grand declarations from a very small baker; warm and earnest.',
          recurring: true,
        },
        {
          id: 'neris',
          name: 'Neris Cinder',
          role: 'broker of the open road',
          description: 'Middle-aged fiend with muted plum skin, short onyx horns, a neat silver bob and a copper-lined charcoal coat, unfolding her document case into a negotiating table.',
          aliases: ['neris', 'neris cinder', 'broker'],
          voice: 'Crisp, candid about costs, making every clause explicit.',
          recurring: true,
        },
      ]
    : [keeper];

  return { settlement, keeper, residents, provisionalCast };
}

/** Install The Grace Table into CampaignState cleanly (idempotent on existing settlement). */
export function installGraceTable(
  prev: CampaignState,
  opts: { provisionalCast?: boolean } = {},
): { state: CampaignState; hub: GraceTableHub } {
  const provisionalCast = opts.provisionalCast ?? !prev.characters['grace-table-keeper'];
  const hub = createGraceTableHub({ provisionalCast });
  const state = structuredClone(prev);
  state.settlements = { ...(state.settlements ?? {}) };
  if (!state.settlements['grace-table']) {
    state.settlements['grace-table'] = structuredClone(hub.settlement);
  }
  for (const r of hub.residents) {
    if (!state.characters[r.id]) {
      state.characters[r.id] = {
        id: r.id,
        name: r.name,
        status: 'present',
        location: 'grace-table',
        disposition: 1,
        knowledge: [],
        axes: { trust: 1, respect: 1 },
        stance: 'peaceful',
      };
    }
  }
  return { state, hub };
}

export interface SupplyPropagationResult {
  state: CampaignState;
  propagated: boolean;
  travelDays?: number;
  reason: string;
}

/**
 * Propagate Ashford Bridgehead's `tradeLink` state to The Grace Table strictly
 * along `travel-graph.json` once enough days have passed for a carrier to ride
 * through. Never leaks omnisciently if `daysElapsed < travelDays` or storm blocks
 * the corridor, and records keeper knowledge strictly as `hearsay`.
 */
export function propagateRegionalSupply(
  prev: CampaignState,
  graph: TravelGraph,
  opts: { daysElapsed: number; stormActive?: boolean; carrierId?: string },
): SupplyPropagationResult {
  const state = structuredClone(prev);
  const ashford = state.settlements?.ashford;
  const graceTable = state.settlements?.['grace-table'];
  if (!ashford || !graceTable) {
    return { state, propagated: false, reason: 'Ashford or The Grace Table is not established in state.' };
  }

  const travelDays = travelDaysBetween(graph, 'ashford', 'grace-table', {
    stormActive: Boolean(opts.stormActive),
    needsCart: ashford.tradeLink === 'carts-open',
  });
  if (travelDays === undefined) {
    return { state, propagated: false, reason: 'Corridor between Ashford and The Grace Table is currently impassable.' };
  }
  if (opts.daysElapsed < travelDays) {
    return {
      state,
      propagated: false,
      travelDays,
      reason: `No carrier has arrived yet (${opts.daysElapsed} of ${travelDays} travel days elapsed).`,
    };
  }

  const carrier = opts.carrierId ?? 'carter';
  let noticeId = 'ashford-news-foot';
  let noticeText = 'Carriers report Ashford Crossing open on foot only; heavy flour sacks still wait east of the gorge.';
  let knowledgeSummary = 'A carrier arrived from Ashford saying the bridge carries travellers on foot but not heavy carts.';

  if (ashford.tradeLink === 'carts-open') {
    graceTable.tradeLink = 'carts-open';
    graceTable.menuTag = 'hearty';
    noticeId = 'ashford-news-carts';
    noticeText = 'First grain carts rolled in from Ashford Bridgehead; fresh loaves and lentil stew on the common table.';
    knowledgeSummary = 'A carter arrived from Ashford reporting the braced crossing is open to heavy wagons.';
  } else if (ashford.tradeLink === 'disrupted') {
    graceTable.tradeLink = 'disrupted';
    graceTable.menuTag = 'scarce';
    noticeId = 'ashford-news-disrupted';
    noticeText = 'Word from Ashford says the crossing is strained and wagons turned back; pantry keeps plain broth until carts resume.';
    knowledgeSummary = 'A rider arrived from Ashford saying the crossing is disrupted and Mara packed her joinery tools west.';
  } else {
    graceTable.tradeLink = 'foot-only';
    graceTable.menuTag = 'plain';
  }

  if (!graceTable.notices.some((n) => n.id === noticeId)) {
    graceTable.notices.push({
      id: noticeId,
      author: carrier,
      text: noticeText,
      turn: state.turn,
    });
  }

  // Record carrier hearsay on whichever keeper is active (Iri Fen or canon innkeeper).
  const keeper = state.characters.iri ?? state.characters['grace-table-keeper'];
  if (keeper && !keeper.knowledge.some((k) => k.fact === `supply:${noticeId}`)) {
    keeper.knowledge.push({
      fact: `supply:${noticeId}`,
      kind: 'hearsay',
      source: carrier,
      certainty: 'likely',
      corroborated: false,
      beliefState: 'holds',
      summary: knowledgeSummary,
      turn: state.turn,
    });
  }

  return {
    state,
    propagated: true,
    travelDays,
    reason: `Carrier arrived after ${travelDays} days with ${ashford.tradeLink} supply news.`,
  };
}

const MAX_OFFSCREEN_NOTICES = 8;

/**
 * Shows what offscreen people did, or could not do, where the player can see it: a notice at the settlement they are in,
 * and a scarcer menu when someone could not get the stock they needed. Reads only each character's own witnessed record
 * (never `state.facts`), adds each notice once, and keeps the newest few. Mutates `state`; returns how many were added.
 */
export function postOffscreenNotices(state: CampaignState): number {
  let added = 0;
  for (const ch of Object.values(state.characters)) {
    const place = ch.location ? state.settlements?.[ch.location] : undefined;
    if (!place) continue;
    for (const k of ch.knowledge) {
      if ((k.kind !== 'witnessed' && !(k.secret && k.revealed)) || (k.secret && !k.revealed) || !OFFSCREEN_FACT.test(k.fact)) continue;
      const id = `offscreen:${k.fact}`;
      if (place.notices.some((n) => n.id === id)) continue;
      place.notices.push({ id, author: ch.id, text: k.summary, turn: k.turn });
      added += 1;
      if (/^thwarted:action:[^:]+:[^:]+:resources$/.test(k.fact) && place.menuTag) place.menuTag = 'scarce';
    }
    const offscreen = place.notices.filter((n) => n.id.startsWith('offscreen:'));
    for (const old of offscreen.slice(0, Math.max(0, offscreen.length - MAX_OFFSCREEN_NOTICES))) {
      place.notices.splice(place.notices.indexOf(old), 1);
    }
  }
  return added;
}
