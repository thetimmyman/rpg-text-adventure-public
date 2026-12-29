/**
 * Scripted closing epilogue after the final road level.
 *
 * Authored rather than model-written:
 *   1. Its own summary: the road to Varrow lies open, and this part of the story ends here.
 *   2. One authored beat per open thread, chosen strictly from committed CampaignState:
 *      - the stormglass shard (carried or not);
 *      - the Wayroll carrier (kept, returned, or never carried);
 *      - who still walks with Aren;
 *      - those above and those below, by standing.
 *   3. A plain-words recap of three or four Ledger deeds, without stating a moral.
 *   4. A non-continuing closing terminal (`continues: false`) powering a clear
 *      "this part of the story is over" screen, promising no sequel and leaving
 *      Corvan's fate unknown.
 *
 * Pure module: zero DB, React, network, or model imports.
 */
import { POWER_NAME, playerTextProblems } from './powers';
import { wrongPronounFor } from './pronouns';
import { renderDeep, type Protagonist } from './protagonist';
import {
  SCHEMA_VERSION,
  type AffordanceDef,
  type CampaignState,
  type ChapterPlan,
  type CharacterDef,
  type Effect,
  type FeatureDef,
  type ItemDef,
  type Provenance,
} from './schema';
import { companionsOf } from './journey';

export const ROAD_EPILOGUE_CHAPTER_ID = 'epilogue';
export const ROAD_EPILOGUE_TITLE = 'The Road to Varrow';
export const ROAD_EPILOGUE_OVER_HEADING = 'This part of the story is over.';
export const ROAD_EPILOGUE_SUMMARY = 'The road to Varrow lies open, and this part of the story ends here.';

const OVERLOOK_ID = 'epilogue:overlook';
const ROAD_BACK_ID = 'epilogue:road-back';
const VARROW_ROAD_ID = 'epilogue:varrow-road';
export const EPILOGUE_FINISHED_FLAG = 'epilogue:finished';
export const EPILOGUE_CARRIER_RETURNED_FLAG = 'epilogue:carrier-returned';

export type CarrierStatus = 'kept' | 'returned' | 'none';
export type CompanionId = 'liss' | 'wren' | 'waykeeper';

export interface FactionPosture {
  standing: number;
  attention: number;
  pact: boolean;
  hostile: boolean;
}

export interface RoadEpilogueFacts {
  kind: 'epilogue';
  protagonist: Protagonist;
  carriesShard: boolean;
  carrierStatus: CarrierStatus;
  waykeeperAttitude: string;
  records: string;
  hadCarrierLead: boolean;
  hasCloak: boolean;
  companions: CompanionId[];
  host: FactionPosture;
  hollow: FactionPosture;
  deeds: string[];
}

export interface RoadEpilogueDraft {
  kind: 'epilogue';
  title: string;
  opening: string;
  summary: string;
}

export interface RoadEpilogueBeats {
  shard: string;
  carrier: string;
  company: string;
  powers: string;
}

export interface RoadEpilogueView {
  heading: string;
  summary: string;
  beats: RoadEpilogueBeats;
  deeds: string[];
}

const NAMES: Record<CompanionId, string> = {
  liss: 'Liss',
  wren: 'Wren',
  waykeeper: 'the Brass Waykeeper',
};

const FALLBACK_CHARACTERS: Record<CompanionId, CharacterDef> = {
  liss: {
    id: 'liss',
    name: 'Liss',
    role: 'your older sister, a lamp-mender',
    description: 'Liss, steady-handed and watchful on the road.',
    aliases: ['sister', 'liss'],
    recurring: true,
  },
  wren: {
    id: 'wren',
    name: 'Wren',
    role: 'your friend from the courtyard',
    description: 'Wren, quick-eyed and never far from the edge of the road.',
    aliases: ['wren', 'friend'],
    recurring: true,
  },
  waykeeper: {
    id: 'waykeeper',
    name: 'the Brass Waykeeper',
    role: 'keeper of Highcairn’s road records',
    description: 'A tall brass figure with a shaded face and a steady lamp behind its chest plate.',
    aliases: ['waykeeper', 'brass waykeeper', 'keeper'],
    recurring: true,
  },
};

const FALLBACK_WAY_CARRIER: ItemDef = {
  id: 'way-carrier',
  name: 'the Wayroll carrier',
  description: 'A sealed brass carrier, the length of a forearm, with the Waykeeper’s records inside.',
  aliases: ['carrier', 'case', 'wayroll', 'roll', 'records'],
};

/**
 * Determine whether the sealed Wayroll carrier is currently kept by Aren,
 * was carried and returned/released, or was never carried by Aren.
 */
export function carrierStatusOf(state: CampaignState): CarrierStatus {
  const heldByAren = (state.inventory.boy ?? []).includes('way-carrier');
  if (heldByAren) return 'kept';
  if (state.flags[EPILOGUE_CARRIER_RETURNED_FLAG] || state.flags['carrier-returned']) return 'returned';
  const rollPromise = state.promises.find((p) => p.id === 'carry-the-roll');
  if (rollPromise && (rollPromise.status === 'kept' || rollPromise.status === 'released')) return 'returned';
  const wasEntrusted =
    Boolean(rollPromise) ||
    Boolean(state.characters.boy?.knowledge.some((k) => k.fact === 'carrier-entrusted' || k.fact === 'carrier-given')) ||
    Boolean(state.characters.veteran?.knowledge.some((k) => k.fact === 'carrier-given'));
  return wasEntrusted ? 'returned' : 'none';
}

const CORVAN_DECIDED =
  /\bCorvan\b[^.]*\b(dead|died|alive|found|returned|safe|killed|drowned|perished|survived|escaped)\b/i;

function cleanLedgerLine(raw: string, sex: Protagonist['sex']): string {
  const rendered = renderDeep(raw, sex).replace(/\s+/g, ' ').trim();
  if (!rendered) return '';
  return /[.!?]$/.test(rendered) ? rendered : `${rendered}.`;
}

/**
 * Pick up to `max` (default 4, aiming for 3–4 when available) distinct Ledger deeds
 * in plain words, spread across the campaign without stating any moral.
 */
export function selectEpilogueDeeds(state: CampaignState, max = 4): string[] {
  const safe = (text: string) =>
    text.length > 0 &&
    !CORVAN_DECIDED.test(text) &&
    playerTextProblems({ id: 'deed', text } as unknown as { id: string }).length === 0 &&
    !wrongPronounFor(text, false, state.protagonist.sex);

  const dedupe = (list: string[]): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of list) {
      const line = cleanLedgerLine(raw, state.protagonist.sex);
      const key = line.toLowerCase();
      if (!line || seen.has(key) || !safe(line)) continue;
      seen.add(key);
      out.push(line);
    }
    return out;
  };

  const boyDeeds = dedupe(state.deeds.filter((d) => d.actor === 'boy').map((d) => d.summary));
  const vetDeeds = dedupe(state.deeds.filter((d) => d.actor !== 'boy').map((d) => d.summary));

  const pickSpread = (items: string[], limit: number): string[] => {
    if (items.length <= limit) return items;
    const picked: string[] = [];
    const indices = new Set<number>();
    for (let i = 0; i < limit; i++) {
      const idx = Math.round((i * (items.length - 1)) / (limit - 1));
      if (!indices.has(idx)) {
        indices.add(idx);
        picked.push(items[idx]!);
      }
    }
    return picked;
  };

  if (boyDeeds.length >= 3) return pickSpread(boyDeeds, max);
  const combined = dedupe([...boyDeeds, ...vetDeeds]);
  if (combined.length >= 3) return pickSpread(combined, max);

  // Graceful fallback for sparse synthetic states with fewer than 3 recorded deeds.
  const historyLines = dedupe(state.history.map((h) => h.summary));
  return pickSpread(dedupe([...combined, ...historyLines]), Math.min(max, Math.max(3, combined.length)));
}

export function roadEpilogueFacts(state: CampaignState): RoadEpilogueFacts {
  return {
    kind: 'epilogue',
    protagonist: state.protagonist,
    carriesShard: Object.values(state.inventory).some((held) => held?.includes('stormglass-shard')),
    carrierStatus: carrierStatusOf(state),
    waykeeperAttitude: typeof state.flags.waykeeper === 'string' ? state.flags.waykeeper : 'none',
    records: typeof state.flags.records === 'string' ? state.flags.records : 'none',
    hadCarrierLead: state.flags['lead-found'] === 'carrier',
    hasCloak: (state.inventory.boy ?? []).includes('veteran-cloak'),
    companions: companionsOf(state),
    host: {
      standing: state.factions.host.standing,
      attention: state.factions.host.attention,
      pact: state.factions.host.pact,
      hostile: state.factions.host.hostile,
    },
    hollow: {
      standing: state.factions.hollow.standing,
      attention: state.factions.hollow.attention,
      pact: state.factions.hollow.pact,
      hostile: state.factions.hollow.hostile,
    },
    deeds: selectEpilogueDeeds(state, 4),
  };
}

export function roadEpilogueFactSheet(f: RoadEpilogueFacts): string[] {
  const out = [
    ROAD_EPILOGUE_SUMMARY,
    f.carriesShard
      ? 'Aren carries the stormglass shard.'
      : 'Aren does not carry a stormglass shard.',
    f.carrierStatus === 'kept'
      ? 'Aren still carries the sealed Wayroll carrier.'
      : f.carrierStatus === 'returned'
        ? 'The Wayroll carrier was returned out of Aren’s keeping.'
        : 'Aren never carried the Wayroll carrier.',
    f.companions.length
      ? `Walking with Aren: ${f.companions.map((c) => NAMES[c]).join(', ')}.`
      : 'None of Aren’s close companions walks beside Aren.',
    `Above standing ${f.host.standing} (pact=${f.host.pact}, hostile=${f.host.hostile}); below standing ${f.hollow.standing} (pact=${f.hollow.pact}, hostile=${f.hollow.hostile}).`,
  ];
  return out;
}

export function roadEpilogueDraft(_f: RoadEpilogueFacts): RoadEpilogueDraft {
  return { kind: 'epilogue', title: ROAD_EPILOGUE_TITLE, opening: ROAD_EPILOGUE_SUMMARY, summary: ROAD_EPILOGUE_SUMMARY };
}

export function roadEpilogueDraftProblems(d: RoadEpilogueDraft, _f: RoadEpilogueFacts): string[] {
  const out: string[] = [];
  if (!d.title.trim()) out.push('epilogue title is empty');
  if (!d.summary.trim()) out.push('epilogue summary is empty');
  return out;
}

// ---------------------------------------------------------------------------
// Authored thread beats (strictly state-driven, canon-safe, zero pronouns for Wren)
// ---------------------------------------------------------------------------
function shardBeat(f: RoadEpilogueFacts): string {
  if (f.carriesShard) {
    return 'In your pocket the stormglass shard is cold against your knuckles, humming a faint, steady note toward the eastern mountains where the storm went to ground. Whatever made the Stormcrowned is still out there, and the glass has not forgotten the way.';
  }
  return 'You carry no stormglass with you—only the road dust on your boots—yet dark cloud still sits unbroken on the far eastern peaks. Whatever made the Stormcrowned is still out there.';
}

function carrierBeat(f: RoadEpilogueFacts): string {
  if (f.carrierStatus === 'kept') {
    const waystationNote = f.hadCarrierLead
      ? ' The voice behind the waystation door already knows its seal is on the road.'
      : '';
    if (f.companions.includes('waykeeper')) {
      return `The sealed brass Wayroll carrier still hangs heavy at your hip, its lead unbroken and its warden long gone.${waystationNote} Beside you the Brass Waykeeper keeps count of the leagues and waits to see what you will do with its charge.`;
    }
    return `The sealed brass Wayroll carrier still hangs heavy at your hip, its lead unbroken.${waystationNote} The warden of the gate it was meant for is gone, and the Waykeeper’s charge stays in your keeping.`;
  }
  if (f.carrierStatus === 'returned') {
    if (f.companions.includes('waykeeper')) {
      return 'The sealed brass Wayroll carrier is no longer at your hip; it rests back in the Brass Waykeeper’s keeping, its seal accounted for and its weight laid down.';
    }
    return 'The sealed brass Wayroll carrier is no longer at your hip; that charge has passed out of your hands and its weight is laid down.';
  }
  if (f.companions.includes('waykeeper')) {
    return f.records === 'drowned'
      ? 'You never carried the Wayroll carrier; Highcairn’s rolls went down with the cistern, and the Brass Waykeeper walks empty-handed save for its own ledger.'
      : 'You never carried the Wayroll carrier; the Brass Waykeeper kept charge of what remained of Highcairn’s rolls itself.';
  }
  return 'You never carried the Wayroll carrier; whatever remained of the Waykeeper’s sealed rolls stayed behind at Highcairn.';
}

function companyBeat(f: RoadEpilogueFacts): string {
  const hasLiss = f.companions.includes('liss');
  const hasWren = f.companions.includes('wren');
  const hasKeeper = f.companions.includes('waykeeper');

  if (hasLiss && hasWren && hasKeeper) {
    return 'Liss walks at your shoulder checking the knots on the packs, Wren keeps pace beside you pocketing flat pebbles from the ruts, and the Brass Waykeeper ticks steadily at the rear with its ledger tucked under one brass arm.';
  }
  if (hasLiss && hasWren) {
    return 'Liss walks at your shoulder checking the knots on the packs, and Wren keeps pace beside you, kicking loose gravel along the ruts and pointing out the roofs far down in the valley.';
  }
  if (hasLiss && hasKeeper) {
    return 'Liss walks at your shoulder checking the knots on the packs, and the Brass Waykeeper ticks steadily behind you with its ledger tucked under one brass arm.';
  }
  if (hasWren && hasKeeper) {
    return 'Wren keeps pace beside you, squinting down the valley road and counting chimney smoke, while the Brass Waykeeper ticks steadily behind you with its ledger tucked under one brass arm.';
  }
  if (hasLiss) {
    return 'Liss walks at your shoulder, checking the knots on the packs and looking down the valley road without hurrying you.';
  }
  if (hasWren) {
    return 'Wren keeps pace beside you, kicking loose gravel off the ruts and pointing out the roofs far down in the valley.';
  }
  if (hasKeeper) {
    return 'The Brass Waykeeper walks beside you at its even, ticking pace, its ledger tucked under one brass arm and its shaded face turned down the valley road.';
  }
  return 'You walk the crest beside the quiet line of survivors from Highcairn, with none of your closest company at your elbow—only the people who made it this far and the road ahead.';
}

function powersBeat(f: RoadEpilogueFacts): string {
  const above = POWER_NAME.host;
  const below = POWER_NAME.hollow;
  const capAbove = above.replace(/^./, (c) => c.toUpperCase());
  const capBelow = below.replace(/^./, (c) => c.toUpperCase());

  const hostOpen = f.host.standing > 0 || f.host.pact;
  const hollowOpen = f.hollow.standing > 0 || f.hollow.pact;

  if (f.host.hostile && f.hollow.hostile) {
    return `Both ${above} and ${below} have turned against you; neither offers a hand on the road ahead.`;
  }
  if (f.host.hostile) {
    if (hollowOpen) {
      return `${capAbove} have turned cold and closed their hand to you, while ${below} keep an open account with your name on it.`;
    }
    if (f.hollow.standing < 0) {
      return `${capAbove} have turned against you, and ${below} keep a cool distance after what you refused them.`;
    }
    return `${capAbove} have turned against you, and you have taken nothing from ${below}.`;
  }
  if (f.hollow.hostile) {
    if (hostOpen) {
      return `${capBelow} have turned cold and closed their hand to you, while ${above} keep an open account with your name on it.`;
    }
    if (f.host.standing < 0) {
      return `${capBelow} have turned against you, and ${above} keep a cool distance after what you refused them.`;
    }
    return `${capBelow} have turned against you, and you have taken nothing from ${above}.`;
  }
  if (hostOpen && hollowOpen) {
    return `Both ${above} and ${below} hold standing with you and keep count of the accounts opened along the road.`;
  }
  if (hostOpen) {
    const bond = f.host.pact ? 'a covenant and an open account' : f.host.standing >= 2 ? 'firm standing and an open account' : 'an open account';
    const otherClause = f.hollow.standing < 0 ? `${below} keep a cool watch after what you refused them` : `you owe nothing to ${below}`;
    return `${capAbove} hold ${bond} with you, while ${otherClause}.`;
  }
  if (hollowOpen) {
    const bond = f.hollow.pact ? 'a covenant and an open account' : f.hollow.standing >= 2 ? 'firm standing and an open account' : 'an open account';
    const otherClause = f.host.standing < 0 ? `${above} keep a cool watch after what you refused them` : `you owe nothing to ${above}`;
    return `${capBelow} hold ${bond} with you, while ${otherClause}.`;
  }
  if (f.host.standing < 0 && f.hollow.standing < 0) {
    return `Both ${above} and ${below} remember what you refused them, and neither expects a favour from you now.`;
  }
  if (f.host.standing < 0) {
    return `${capAbove} remember what you refused them, and you took nothing from ${below} either.`;
  }
  if (f.hollow.standing < 0) {
    return `${capBelow} remember what you refused them, and you took nothing from ${above} either.`;
  }
  return `Offers waited along the road from ${above} and from ${below}, and you come down toward Varrow on your own footing, owing neither.`;
}

export function roadEpilogueBeats(f: RoadEpilogueFacts): RoadEpilogueBeats {
  return {
    shard: shardBeat(f),
    carrier: carrierBeat(f),
    company: companyBeat(f),
    powers: powersBeat(f),
  };
}

function deedsParagraph(deeds: string[]): string {
  if (!deeds.length) return '';
  return `What stands in the ledger of the road:\n${deeds.map((d) => `— ${d}`).join('\n')}`;
}

export function roadEpilogueViewFor(state: CampaignState): RoadEpilogueView {
  const f = roadEpilogueFacts(state);
  return {
    heading: ROAD_EPILOGUE_OVER_HEADING,
    summary: ROAD_EPILOGUE_SUMMARY,
    beats: roadEpilogueBeats(f),
    deeds: f.deeds,
  };
}

function companionFarewellText(id: CompanionId): string {
  switch (id) {
    case 'liss':
      return 'Liss adjusts the strap across her shoulder and looks out over the valley road. "We are still here," she says, plainly. "That is enough for today."';
    case 'wren':
      return 'Wren stops at the crest, squinting down at the smoke rising from the valley roofs. "I bet Varrow has pies," Wren says, and grins once before looking back at the road.';
    case 'waykeeper':
      return 'The Brass Waykeeper closes its ledger with a dry click. "Highcairn to Varrow ridge," it says. "Recorded. The road ahead is open."';
  }
}

/**
 * Compile the authored closing epilogue chapter from live CampaignState.
 * Validates through the standard bounded validator (`closing: true`, `continues: false`).
 */
export function compileRoadEpilogue(
  state: CampaignState,
  previous: ChapterPlan[],
  provenance: Provenance = { source: 'authored', generatedAt: new Date().toISOString() },
): ChapterPlan {
  const f = roadEpilogueFacts(state);
  const beats = roadEpilogueBeats(f);

  const knownChars: CharacterDef[] = [];
  for (const id of f.companions) {
    const prior = [...previous].reverse().flatMap((p) => p.characters).find((c) => c.id === id);
    knownChars.push(prior ?? FALLBACK_CHARACTERS[id]);
  }

  const carried: ItemDef[] = [];
  for (const id of new Set(state.inventory.boy ?? [])) {
    const prior = [...previous].reverse().flatMap((p) => p.items).find((i) => i.id === id);
    if (prior) carried.push(prior);
    else if (id === 'way-carrier') carried.push(FALLBACK_WAY_CARRIER);
  }
  if (f.carrierStatus === 'kept' && !carried.some((i) => i.id === 'way-carrier')) {
    carried.push(FALLBACK_WAY_CARRIER);
  }

  const cloakNote = f.hasCloak
    ? ' Corvan’s pine-green cloak rests folded across your pack; far back in the hills Highcairn is silent, and what became of Corvan at the gate remains unknown.'
    : ' Far back in the hills Highcairn is silent, and what became of Corvan at the gate remains unknown.';

  const openingLead = `Past the last way-mark the road clears the ridge and opens down into the wide valley toward Varrow. ${ROAD_EPILOGUE_SUMMARY}${cloakNote}`;
  const deedsBlock = deedsParagraph(f.deeds);

  const intro = [
    openingLead,
    beats.company,
    beats.shard,
    beats.carrier,
    beats.powers,
    ...(deedsBlock ? [deedsBlock] : []),
  ].join('\n\n');

  const canReturnCarrier = f.carrierStatus === 'kept' && f.companions.includes('waykeeper');
  const openCarryPromise = state.promises.some((p) => p.id === 'carry-the-roll' && p.status === 'made');

  const features: FeatureDef[] = [
    {
      id: ROAD_BACK_ID,
      name: 'the road behind',
      location: OVERLOOK_ID,
      aliases: ['road behind', 'back', 'hills', 'highcairn', 'ledger', 'deeds'],
      hidden: false,
      descriptions: [
        {
          text: 'From the ridge the long road back winds out of sight through the folds of country you crossed. Far in the distance the high hills around Highcairn sit quiet under cloud.',
        },
      ],
    },
    {
      id: VARROW_ROAD_ID,
      name: 'the road to Varrow',
      location: OVERLOOK_ID,
      aliases: ['varrow', 'road to varrow', 'road ahead', 'valley', 'valley road', 'road'],
      hidden: false,
      descriptions: [
        {
          text: 'Below the crest the road drops cleanly into open valley country toward Varrow, clear of the rain.',
        },
      ],
    },
  ];

  const affordances: AffordanceDef[] = [
    {
      id: 'epilogue:look-back',
      verb: 'examine',
      target: ROAD_BACK_ID,
      location: OVERLOOK_ID,
      label: 'Look back over the road you walked',
      aliases: ['look back', 'look along the road', 'remember', 'ledger', 'deeds', 'highcairn'],
      once: true,
      hidden: false,
      free: true,
      major: false,
      priority: 4,
      suggest: true,
      facts: [],
      effects: [],
      text: [
        'You pause at the crest and look back across the country behind you. Far off, Highcairn sits silent in the hills, and what became of Corvan at the gate remains unknown.',
        deedsBlock || 'Every league from the old bell to this ridge is already written in the ledger.',
      ].join('\n\n'),
    },
    ...(f.companions.length
      ? [
          {
            id: 'epilogue:company-word',
            verb: 'talk',
            target: f.companions[0]!,
            location: OVERLOOK_ID,
            npc: f.companions[0]!,
            label: `Speak with ${NAMES[f.companions[0]!]} before going down`,
            aliases: ['talk', 'speak', 'chat', `talk to ${NAMES[f.companions[0]!].toLowerCase()}`],
            once: true,
            hidden: false,
            free: true,
            major: false,
            priority: 3,
            suggest: true,
            facts: [],
            effects: [],
            text: companionFarewellText(f.companions[0]!),
          } as AffordanceDef,
        ]
      : []),
    ...(canReturnCarrier
      ? [
          {
            id: 'epilogue:return-carrier',
            verb: 'give',
            target: 'waykeeper',
            object: 'way-carrier',
            location: OVERLOOK_ID,
            npc: 'waykeeper',
            label: 'Return the Wayroll carrier to the Brass Waykeeper',
            aliases: ['return carrier', 'give carrier', 'return the carrier', 'hand back the carrier', 'give wayroll', 'return wayroll'],
            once: true,
            hidden: false,
            major: true,
            priority: 7,
            suggest: true,
            when: { has: { who: 'boy', item: 'way-carrier' } },
            facts: ['Aren returned the sealed Wayroll carrier to the Brass Waykeeper at the Varrow ridge.'],
            effects: [
              { take: { who: 'boy', item: 'way-carrier' } },
              { set: EPILOGUE_CARRIER_RETURNED_FLAG },
              ...(openCarryPromise
                ? [
                    {
                      promise: {
                        id: 'carry-the-roll',
                        by: 'veteran',
                        to: 'waykeeper',
                        summary: 'Carry the sealed Wayroll carrier to the warden of the gate.',
                        status: 'released',
                      },
                    } as Effect,
                  ]
                : []),
              {
                learn: {
                  who: 'boy',
                  fact: 'epilogue:carrier-returned',
                  kind: 'witnessed',
                  summary: 'Returned the sealed Wayroll carrier to the Brass Waykeeper above the Varrow road.',
                },
              },
              {
                event: {
                  summary: 'Returned the sealed Wayroll carrier to the Brass Waykeeper above the Varrow road.',
                  pivotal: true,
                },
              },
            ],
            text: 'You unhook the sealed brass carrier and hold it out. The Brass Waykeeper turns it once between its jointed hands, inspects the unbroken lead, and tucks it carefully beside its ledger. "Accounted for," it says. "The gate is gone, and the roll is not."',
          } as AffordanceDef,
        ]
      : []),
    {
      id: 'epilogue:take-varrow-road',
      verb: 'go',
      target: VARROW_ROAD_ID,
      location: OVERLOOK_ID,
      label: 'Take the road down toward Varrow',
      aliases: ['go on', 'take the road', 'varrow', 'walk on', 'step down', 'end', 'finish'],
      once: true,
      hidden: false,
      major: true,
      priority: 9,
      suggest: true,
      facts: [ROAD_EPILOGUE_SUMMARY],
      effects: [
        { set: EPILOGUE_FINISHED_FLAG },
        { event: { summary: ROAD_EPILOGUE_SUMMARY, pivotal: true } },
      ],
      text: 'You step off the crest onto the road down toward Varrow. The valley opens ahead, clear of the rain, and this part of the story ends here.',
      ...(canReturnCarrier
        ? {
            variants: [
              {
                when: { flag: EPILOGUE_CARRIER_RETURNED_FLAG },
                text: 'With the brass carrier back in the Waykeeper’s hands, you step off the crest onto the road down toward Varrow. The valley opens ahead, clear of the rain, and this part of the story ends here.',
              },
              {
                text: 'With the brass carrier still slung at your hip, you step off the crest onto the road down toward Varrow. The valley opens ahead, clear of the rain, and this part of the story ends here.',
              },
            ],
          }
        : {}),
    },
  ];

  const plan: ChapterPlan = {
    schemaVersion: SCHEMA_VERSION,
    id: ROAD_EPILOGUE_CHAPTER_ID,
    title: ROAD_EPILOGUE_TITLE,
    kind: 'authored',
    closing: true,
    premise: ROAD_EPILOGUE_SUMMARY,
    start: { phase: 'epilogue', locations: { boy: OVERLOOK_ID } },
    setup: [
      { place: { who: 'boy', location: OVERLOOK_ID } },
      { control: 'boy' },
      ...f.companions.map((c): Effect => ({ character: { id: c, location: OVERLOOK_ID } })),
    ],
    phases: [
      {
        id: 'epilogue',
        title: ROAD_EPILOGUE_TITLE,
        control: 'boy',
        intro,
        objective: [
          { when: { flag: EPILOGUE_FINISHED_FLAG }, text: ROAD_EPILOGUE_OVER_HEADING },
          { text: 'Take the road down toward Varrow when you are ready.' },
        ],
      },
    ],
    locations: [
      {
        id: OVERLOOK_ID,
        name: 'the Varrow Ridge',
        aliases: ['ridge', 'overlook', 'crest', 'road', 'here'],
        descriptions: [
          {
            text: 'A broad crest above the valley where the high road levels out and turns cleanly down toward Varrow.',
          },
        ],
        exits: [],
      },
    ],
    features,
    items: carried,
    characters: knownChars,
    affordances,
    terminals: [
      {
        id: 'epilogue:complete',
        when: { flag: EPILOGUE_FINISHED_FLAG },
        summary: ROAD_EPILOGUE_SUMMARY,
        continues: false,
      },
    ],
    exclusive: previous.flatMap((p) => p.exclusive),
    opportunity: ROAD_EPILOGUE_SUMMARY,
    provenance,
  };

  return renderDeep(plan, state.protagonist.sex);
}
