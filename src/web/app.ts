/**
 * The Two Manuals web app: start (demo pair, installation method) → screen B for each check →
 * summary and "Send to a certified technician". All rules live in the tested modules
 * (router, step machine, view model, offline guide); this file only wires events and draws.
 */
import {
  askGuide,
  checkCard,
  checkStrip,
  createFlow,
  current,
  reduce,
  reminderList,
  type CheckCard,
  type DeviceModelInfo,
  type FlowState,
  type GuideAnswer,
  type RouteResult,
  type TwoManuals,
} from '../app';
import type { Services } from '../firebase/init';
import type { PhotoInput } from '../device/photoCheck';
import type { Check, InstallPath, Verdict } from '../schema';
import { formatPageRef } from '../ui/strings';
import { h, svg, ICON_ARROW, ICON_CLOUD, ICON_LOCK } from './dom';
import { DEMO_PAIRS, DIRECTION_TEXT, pairById, topicOf, type DemoPair, type Direction, type SampleCatalog, type SamplePhoto } from './demo';
import type { LoadedPack } from './packLoader';
import { photoFromUrl, preparePhoto } from './photo';
import { mailtoLink, PATH_TEXT, technicianText } from './summary';

const TECH_FINDER_URL = 'https://www.nhtsa.gov/equipment/car-seats-and-booster-seats#installation-help-inspection';

interface PhotoRecord {
  photo: PhotoInput;
  url: string;
  label?: string;
  sample?: SamplePhoto;
}

interface LiveCheck {
  checkId: string;
  busy: boolean;
  startedAt: number;
  hint: Verdict | null;
  hintMs: number | null;
}

interface DrawerState {
  checkId: string;
  question: string;
  asking: boolean;
  answer: GuideAnswer | null;
  answerMs: number | null;
}

type Screen = 'start' | 'check' | 'summary';

export interface AppDeps {
  services: Services;
  tm: TwoManuals;
  pack: LoadedPack;
  /** Loads the shared pack of another pair or direction. */
  loadPack: (pair: DemoPair, direction: Direction) => Promise<LoadedPack>;
  pairId: DemoPair['id'];
  direction: Direction;
  samples: SampleCatalog;
  device: DeviceModelInfo;
}

const MODEL_LABEL: Record<DeviceModelInfo['kind'], string> = {
  gemma4: 'Gemini Nano (Gemma 4) in Chrome',
  v3nano: "Chrome's default on-device model",
  unknown: 'On-device model (not recognised)',
  none: 'No on-device model',
};

export class TwoManualsApp {
  private screen: Screen = 'start';
  private installPath: InstallPath;
  private pair: DemoPair;
  private direction: Direction;
  private loadingPack = false;
  private consent = true;
  private flow: FlowState | null = null;
  private photos = new Map<string, PhotoRecord>();
  private live: LiveCheck | null = null;
  private drawer: DrawerState | null = null;
  private bannerClosed = false;
  private cloudCalls = 0;
  private notice: string | null = null;
  private preparing: number | null = null;
  private readonly fileInput: HTMLInputElement;

  constructor(
    private root: HTMLElement,
    private d: AppDeps,
  ) {
    this.pair = pairById(d.pairId);
    this.direction = this.pair.directions.includes(d.direction) ? d.direction : this.pair.directions[0]!;
    this.installPath = this.pair.defaultPath;
    this.fileInput = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', capture: 'environment', class: 'sr', 'aria-hidden': 'true' });
    this.fileInput.addEventListener('change', () => {
      const f = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (f) void this.usePhoto(preparePhoto(f), { label: f.name });
    });
    document.body.append(this.fileInput);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.drawer) {
        this.drawer = null;
        this.render();
      }
    });
    // Expose a read-only status for the click-test and the walkthrough recording.
    (globalThis as Record<string, unknown>).__twoManuals = () => this.status();
    this.render();
  }

  private get s() {
    return this.d.services.strings;
  }

  status() {
    const cur = this.flow ? current(this.flow) : undefined;
    return {
      screen: this.screen,
      device: { kind: this.d.device.kind, tokens: this.d.device.tokens, showHint: this.d.device.showHint, status: this.d.device.status },
      pair: this.pair.id,
      direction: this.direction,
      pack: { from: this.d.pack.from, key: this.d.pack.key, checks: this.d.pack.pack.checks.length },
      installPath: this.installPath,
      cloudCalls: this.cloudCalls,
      step: cur
        ? { checkId: cur.checkId, status: cur.status, attempts: cur.attempts, route: cur.last?.route ?? null, held: cur.last?.heldReason ?? null, cloudError: cur.last?.cloudError ?? null, hint: cur.last?.hint?.result ?? null, verdict: cur.last?.final?.result ?? null }
        : null,
      steps: this.flow?.steps.map((x) => x.status) ?? [],
      finished: this.flow?.finished ?? false,
    };
  }

  // ───────────────────────── actions

  private start() {
    this.flow = createFlow(this.d.pack.pack, this.installPath);
    this.photos.clear();
    this.live = null;
    this.drawer = null;
    this.notice = null;
    this.screen = this.flow.finished ? 'summary' : 'check';
    this.render();
    window.scrollTo(0, 0);
  }

  private async choosePair(id: DemoPair['id'], dir: Direction) {
    const P = pairById(id);
    if (P.id === this.pair.id && dir === this.direction) return;
    this.loadingPack = true;
    this.render();
    try {
      const pack = await this.d.loadPack(P, dir);
      this.d.pack = pack;
      if (P.id !== this.pair.id) this.installPath = P.defaultPath;
      this.pair = P;
      this.direction = dir;
      const url = new URL(location.href);
      url.searchParams.set('pair', P.id);
      url.searchParams.set('dir', dir);
      history.replaceState(null, '', url);
    } catch (e) {
      this.notice = e instanceof Error ? e.message : String(e);
    }
    this.loadingPack = false;
    this.render();
  }

  private restart() {
    this.screen = 'start';
    this.flow = null;
    this.photos.clear();
    this.live = null;
    this.drawer = null;
    this.render();
    window.scrollTo(0, 0);
  }

  private currentCheck(): Check | null {
    if (!this.flow || this.flow.finished) return null;
    return this.flow.pack.checks[this.flow.index] ?? null;
  }

  private async usePhoto(p: Promise<{ photo: PhotoInput; url: string }>, meta: { label?: string; sample?: SamplePhoto }) {
    const check = this.currentCheck();
    if (!check || !this.flow) return;
    let prepared;
    try {
      prepared = await p;
    } catch {
      this.notice = this.s.unsupportedImage;
      this.render();
      return;
    }
    this.photos.set(check.id, { ...prepared, ...meta });
    const before = this.flow;
    this.flow = reduce(this.flow, { type: 'photo_taken', checkId: check.id });
    if (this.flow === before) {
      this.render();
      return;
    }
    const attempt = current(this.flow)!.attempts;
    this.live = { checkId: check.id, busy: true, startedAt: performance.now(), hint: null, hintMs: null };
    this.notice = null;
    this.render();
    const online = navigator.onLine !== false;
    if (this.consent && online) this.cloudCalls++;
    let result: RouteResult;
    try {
      result = await this.d.tm.router.check(check, prepared.photo, {
        cloudConsent: this.consent,
        device: this.d.device,
        onHint: (hint) => {
          if (this.live?.checkId !== check.id) return;
          this.live.hint = hint;
          this.live.hintMs = Math.round(performance.now() - this.live.startedAt);
          this.render();
        },
      });
    } catch (e) {
      this.flow = reduce(this.flow, { type: 'error', checkId: check.id, code: e instanceof Error ? e.message : 'error' });
      this.live = null;
      this.render();
      return;
    }
    this.flow = reduce(this.flow, { type: 'result', checkId: check.id, attempt, result });
    if (this.live?.checkId === check.id) this.live.busy = false;
    this.render();
  }

  private async retryCloud(askConsent: boolean) {
    const check = this.currentCheck();
    const rec = check ? this.photos.get(check.id) : undefined;
    const step = this.flow ? current(this.flow) : undefined;
    if (!check || !rec || !step?.last || !this.flow) return;
    if (askConsent) this.consent = true;
    this.live = { checkId: check.id, busy: true, startedAt: performance.now(), hint: step.last.hint, hintMs: this.live?.hintMs ?? null };
    this.render();
    if (navigator.onLine !== false) this.cloudCalls++;
    const result = await this.d.tm.router.retryCloud(check, rec.photo, step.last, { cloudConsent: this.consent, device: this.d.device });
    this.flow = reduce(this.flow, { type: 'result', checkId: check.id, attempt: step.attempts, result });
    if (this.live) this.live.busy = false;
    this.render();
  }

  private retake() {
    const check = this.currentCheck();
    if (check) this.photos.delete(check.id);
    this.live = null;
    this.render();
  }

  private next() {
    if (!this.flow) return;
    this.flow = reduce(this.flow, { type: 'next' });
    this.live = null;
    this.drawer = null;
    if (this.flow.finished) this.screen = 'summary';
    this.render();
    window.scrollTo(0, 0);
  }

  private tryNext() {
    if (!this.flow) return;
    const step = current(this.flow);
    if (step?.status === 'shown') return this.next();
    this.flow = reduce(this.flow, { type: 'next' });
    this.render();
  }

  private toTechnician() {
    if (!this.flow) return;
    const after = reduce(this.flow, { type: 'send_to_technician' });
    if (after.notice === 'locked') {
      // Nothing to hand over from this state (e.g. no photo yet): go to the summary as it is.
      this.screen = 'summary';
    } else {
      this.flow = after;
      this.screen = 'summary';
    }
    this.drawer = null;
    this.render();
    window.scrollTo(0, 0);
  }

  private openGuide() {
    const check = this.currentCheck();
    if (!check) return;
    this.drawer = { checkId: check.id, question: '', asking: false, answer: null, answerMs: null };
    this.render();
    setTimeout(() => (document.getElementById('guide-q') as HTMLInputElement | null)?.focus(), 30);
  }

  private async ask(question: string) {
    const check = this.currentCheck();
    if (!check || !this.drawer || this.drawer.asking) return;
    this.drawer.question = question;
    this.drawer.asking = true;
    this.drawer.answer = null;
    this.render();
    const t0 = performance.now();
    const answer = await askGuide(question, check, this.d.pack.pack, {
      model: this.d.tm.guideModel,
      deviceKind: this.d.device.kind,
      strings: this.s,
      timeoutMs: 30_000,
    });
    if (!this.drawer || this.drawer.checkId !== check.id) return;
    this.drawer.asking = false;
    this.drawer.answer = answer;
    this.drawer.answerMs = Math.round(performance.now() - t0);
    this.render();
  }

  private async prepareDevice() {
    this.preparing = 0;
    this.render();
    try {
      await this.d.tm.device.prepare((p) => {
        this.preparing = p;
        this.render();
      });
    } catch {
      // the banner keeps explaining what to turn on
    }
    this.d.device = await this.d.tm.deviceModel();
    this.preparing = null;
    this.render();
  }

  // ───────────────────────── drawing

  render() {
    const scrollY = window.scrollY;
    const focusId = (document.activeElement as HTMLElement | null)?.id;
    this.root.replaceChildren(
      this.header(),
      this.banner(),
      ...(this.screen === 'start' ? this.startScreen() : this.screen === 'check' ? this.checkScreen() : this.summaryScreen()),
      this.footNote(),
    );
    document.querySelectorAll('.drawer, .drawer-back').forEach((n) => n.remove());
    if (this.drawer && this.screen === 'check') document.body.append(...this.guideDrawer());
    if (focusId) (document.getElementById(focusId) as HTMLElement | null)?.focus();
    this.fit();
    // Layout settles after fonts and images: fit again on the next frames.
    requestAnimationFrame(() => this.fit());
    setTimeout(() => this.fit(), 250);
    void document.fonts?.ready.then(() => this.fit());
    window.scrollTo(0, scrollY);
  }

  /**
   * Zoom: fit the width; on the check screen also fit the height from the top of the page to the
   * row of buttons, so the step and its buttons are on screen without scrolling (banner or not).
   */
  fit() {
    const de = document.documentElement;
    const w = de.clientWidth || window.innerWidth;
    let z = w / 1440;
    // The check screen fits down to its row of buttons, the start screen down to its Start button.
    const anchor = this.screen === 'check' ? this.root.querySelector('.actions') : this.screen === 'start' ? this.root.querySelector('[data-testid=start]') : null;
    if (anchor) {
      const cur = parseFloat(de.style.getPropertyValue('--zoom')) || 1;
      const natural = (anchor.getBoundingClientRect().bottom - this.root.getBoundingClientRect().top) / cur + 14;
      z = Math.min(z, (window.innerHeight || 880) / natural);
    }
    z = Math.max(0.55, Math.min(1.5, z));
    de.style.setProperty('--zoom', z.toFixed(4));
  }

  private header(): HTMLElement {
    const lp = this.d.pack;
    const total = this.d.pack.pack.checks.length;
    const D = this.pair;
    const pages = D.pages.seat + D.pages.car;
    const dev = this.d.device;
    return h(
      'header',
      { class: 'hdr' },
      h('div', { class: 'brand', 'aria-label': 'Two Manuals' }, 'Two Manuals'),
      h('div', { class: 'hdr-div', 'aria-hidden': 'true' }),
      h(
        'div',
        { class: 'pkg' },
        h('div', { class: 'pkg-1' }, h('span', { class: 'caps' }, D.display.seat), ' × ', D.display.car, ' · ', DIRECTION_TEXT[this.direction]),
        h(
          'div',
          { class: 'pkg-2' },
          `2 manuals · ${pages} pages `,
          svg(ICON_ARROW),
          ` ${total} checks · ${lp.from === 'firestore' ? 'Saved for this seat × this car' : 'Saved copy on this computer'}`,
        ),
      ),
      h(
        'div',
        { class: 'hdr-right' },
        h(
          'span',
          { class: `devchip ${dev.showHint ? 'on' : 'off'}`, title: `${dev.status}${dev.tokens ? ` · ${dev.tokens} tokens` : ''}`, 'data-testid': 'device-chip' },
          h('span', { class: 'dot-s' }),
          dev.showHint ? 'On-device hints: Gemma 4' : 'On-device hints: off',
        ),
      ),
    );
  }

  private banner(): Node | string {
    const dev = this.d.device;
    if (this.bannerClosed) return '';
    if (dev.status === 'downloadable' || dev.status === 'downloading' || this.preparing !== null) {
      return h(
        'div',
        { class: 'banner', role: 'status' },
        h('div', null, h('b', null, 'On-device model: '), this.preparing !== null ? `downloading… ${Math.round(this.preparing * 100)}%` : 'needs a one-time download in Chrome. '),
        this.preparing === null ? h('button', { class: 'small-btn', onclick: () => void this.prepareDevice() }, 'Download now') : '',
      );
    }
    if (!dev.flagBanner) return '';
    return h(
      'div',
      { class: 'banner', role: 'note', 'data-testid': 'flag-banner' },
      h(
        'div',
        null,
        h('b', null, 'Instant photo hints need Gemma 4 on this computer. '),
        'Use Chrome 159 or later (now: Chrome Beta), open ',
        h('code', null, 'chrome://flags/#gemma4-for-built-in-ai'),
        ' → Enabled, and turn on On-device AI in ',
        h('code', null, 'chrome://settings/ai'),
        '. Without it every check is still answered by the cloud.',
      ),
      h('button', { class: 'x', 'aria-label': 'Close', onclick: () => ((this.bannerClosed = true), this.render()) }, '×'),
    );
  }

  private footNote(): HTMLElement {
    return h(
      'p',
      { class: 'foot-note' },
      'Two Manuals is a prototype. It shows what the two manuals ask and what a photo shows; it does not certify an installation. ',
      'Hints run on this computer (Chrome’s built-in Gemini Nano through Firebase AI Logic); every verdict comes from Gemini in the cloud through Firebase AI Logic. ',
      'Sample photos: Wikimedia Commons and Flickr (free licences), credited under each photo and in ',
      h('a', { href: 'https://github.com/retailbox-automation/two-manuals/blob/main/ATTRIBUTION.md', target: '_blank', rel: 'noopener' }, 'ATTRIBUTION.md'),
      '.',
    );
  }

  // ── start

  private startScreen(): Node[] {
    const lp = this.d.pack;
    const dev = this.d.device;
    const cfg = this.d.services.config;
    const built = lp.builtAt ? lp.builtAt.slice(0, 10) : null;
    const method = (p: InstallPath, title: string, sub: string) =>
      h('button', { class: `method${this.installPath === p ? ' on' : ''}`, 'aria-pressed': String(this.installPath === p), 'data-testid': `method-${p}`, onclick: () => ((this.installPath = p), this.render()) }, h('b', null, title), h('span', null, sub));
    return [
      h('h1', { class: 'title' }, 'A child-seat install checked against both manuals, one photo at a time.'),
      h(
        'section',
        { class: 'panel' },
        h(
          'div',
          { class: 'box' },
          h('h2', null, 'Demo pair'),
          h(
            'div',
            { class: 'pairs' },
            ...DEMO_PAIRS.map((P) =>
              h(
                'button',
                { class: `pair${P.id === this.pair.id ? ' on' : ''}`, 'aria-pressed': String(P.id === this.pair.id), 'data-testid': `pair-${P.id}`, onclick: () => void this.choosePair(P.id, P.directions[0]!) },
                h('div', { class: 'm' }, P.display.seat, h('small', null, `${P.display.seatNote} · seat manual, ${P.pages.seat} pages`)),
                h('div', { class: 'x' }, '×'),
                h('div', { class: 'm' }, P.display.car, h('small', null, `${P.display.carNote} · ${P.pages.car} pages`)),
              ),
            ),
          ),
          this.pair.directions.length > 1
            ? [
                h('h3', null, 'Which way does the seat face?'),
                h(
                  'div',
                  { class: 'methods' },
                  ...this.pair.directions.map((dir) =>
                    h(
                      'button',
                      { class: `method${this.direction === dir ? ' on' : ''}`, 'aria-pressed': String(this.direction === dir), 'data-testid': `dir-${dir}`, onclick: () => void this.choosePair(this.pair.id, dir) },
                      h('b', null, dir === 'rear' ? 'Rear-facing' : 'Forward-facing'),
                      h('span', null, dir === 'rear' ? 'seat turned toward the back of the car' : 'seat turned toward the front of the car'),
                    ),
                  ),
                ),
              ]
            : '',
          h(
            'p',
            null,
            this.loadingPack ? 'Loading the checks… ' : '',
            `${DIRECTION_TEXT[this.direction][0]!.toUpperCase()}${DIRECTION_TEXT[this.direction].slice(1)}, ${this.pair.display.position} seat. `,
            `${lp.pack.checks.length} photo checks, each with the pages and words of both manuals. `,
            lp.model ? `The pages and quotes were prepared in the cloud (${lp.model} through Firebase AI Logic) and checked against the PDFs` : 'The pages and quotes were checked against the PDFs',
            built ? ` (${built}).` : '.',
          ),
          h('h3', null, 'How is the seat installed?'),
          h('div', { class: 'methods' }, method('lower_anchors', 'Lower anchors', 'LATCH connectors + top tether'), method('seat_belt', 'Vehicle seat belt', 'belt through the belt path + top tether')),
          h(
            'label',
            { class: 'consent' },
            h('input', { type: 'checkbox', checked: this.consent, 'data-testid': 'consent', onchange: (e: Event) => ((this.consent = (e.target as HTMLInputElement).checked), this.render()) }),
            h('span', null, 'Send each photo to the cloud (Gemini through Firebase AI Logic) for the verdict. Photos are not stored. Without this, no check can open the next one.'),
          ),
          h('div', { class: 'row-btns start-btn' }, h('button', { class: 'btn btn-main', 'data-testid': 'start', onclick: () => this.start() }, `Start the ${this.d.pack.pack.checks.length} checks`)),
        ),
        h(
          'div',
          { class: 'box devbox' },
          h('h2', null, 'What runs where'),
          h('div', { class: 'row' }, h('span', null, 'On this computer'), h('b', { 'data-testid': 'device-model', title: dev.tokens ? `model check: a test image cost ${dev.tokens} tokens` : '' }, MODEL_LABEL[dev.kind])),
          h('div', { class: 'row' }, h('span', null, 'Instant photo hint'), h('b', null, dev.showHint ? 'on (about a second, works offline)' : 'off — needs Gemma 4')),
          h('div', { class: 'row' }, h('span', null, 'Verdict for every photo'), h('b', null, `${cfg.cloudCheckModel}, cloud`)),
          h('div', { class: 'row' }, h('span', null, '“Show me where to look”'), h('b', null, dev.kind === 'gemma4' ? 'answers on this computer' : 'what the check asks + pages')),
          h('div', { class: 'row' }, h('span', null, 'Who opens the next check'), h('b', null, 'app code, only on a cloud “Shown”')),
          h('p', null, 'The hint is never the verdict. In our tests, Chrome’s on-device models were not reliable enough to decide a check, so the cloud always does, and a check without a cloud answer stays locked.'),
          dev.status === 'downloadable' ? h('div', { class: 'row-btns' }, h('button', { class: 'small-btn primary', onclick: () => void this.prepareDevice() }, 'Download the on-device model')) : '',
        ),
      ),
    ];
  }

  // ── check (screen B)

  private checkScreen(): Node[] {
    const flow = this.flow!;
    const card = checkCard(flow, this.s);
    if (!card) return this.summaryScreen();
    const check = flow.pack.checks[flow.index]!;
    return [this.strip(flow), this.stepTitle(card), this.columns(card, check), this.actions(card), this.fileInputHolder()];
  }

  private fileInputHolder(): Node {
    return h('div', { class: 'sr' });
  }

  private strip(flow: FlowState): HTMLElement {
    const items = checkStrip(flow, this.s);
    const n = items.length;
    const curIdx = items.findIndex((x) => x.current);
    const lineLeft = 100 / (2 * n);
    const lineWidth = (100 * (n - 1)) / n;
    const doneWidth = curIdx > 0 ? (100 * curIdx) / n : 0;
    const steps = items.map((it) => {
      let dotClass = 'lock';
      let dot: Node | string = svg(ICON_LOCK);
      if (it.current) {
        dotClass = 'now';
        dot = h('span', { class: 'n' }, String(it.number));
      } else if (it.status === 'shown') {
        dotClass = 'done';
        dot = h('span', { class: 'n' }, String(it.number));
      } else if (it.status === 'not_used') {
        dotClass = 'unused';
        dot = '–';
      } else if (it.status === 'technician') {
        dotClass = 'tech';
        dot = 'T';
      }
      return h(
        'li',
        {
          class: `step ${it.current ? 'now' : it.status === 'shown' ? 'done' : it.status === 'not_used' ? 'unused' : 'locked'}`,
          'data-testid': `strip-${it.number}`,
          'aria-current': it.current ? 'step' : null,
          title: it.title,
          // Clicking a later check is "move on": the step machine refuses unless the cloud said Shown.
          onclick: !it.current && it.status !== 'shown' && it.status !== 'not_used' ? () => this.tryNext() : null,
        },
        h('div', { class: 'dot-wrap' }, h('div', { class: `dot ${dotClass}`, 'aria-label': it.status }, dot)),
        h('div', { class: 'lbl' }, it.title),
        h('div', { class: 'pg' }, ...it.pageRef.split(' · ').map((x) => h('span', null, x))),
        it.status === 'not_used' ? h('div', { class: 'tag' }, this.s.chipNotUsed) : '',
      );
    });
    const cur = current(flow);
    const nextIdx = flow.steps.findIndex((st, i) => i > flow.index && st.status !== 'not_used');
    const pill =
      nextIdx < 0
        ? h('div', { class: 'lockpill' }, 'This is the last check.')
        : cur?.status === 'shown'
          ? h('div', { class: 'lockpill open' }, h('span', { class: 'nw' }, `Check ${nextIdx + 1} of ${n}`), ' is open.')
          : h('div', { class: 'lockpill', 'data-testid': 'lock-note' }, h('span', { class: 'nw' }, `Check ${nextIdx + 1} of ${n}`), ' opens after the cloud confirms a photo.');
    return h(
      'section',
      { class: 'stepbar', 'aria-label': `${n} checks` },
      h(
        'ol',
        { class: 'track', style: `--n:${n}` },
        h('li', { class: 'track-line', 'aria-hidden': 'true', style: `left:${lineLeft}%;width:${lineWidth}%` }),
        h('li', { class: 'track-done', 'aria-hidden': 'true', style: `left:${lineLeft}%;width:${doneWidth}%` }),
        ...steps,
      ),
      h('div', { class: 'bar-div', 'aria-hidden': 'true' }),
      pill,
    );
  }

  private stepTitle(card: CheckCard): HTMLElement {
    return h('h1', { class: 'title', 'data-testid': 'step-title' }, h('span', { class: 'w1' }, 'Check'), ` ${card.number} of ${card.total} `, h('span', { class: 'sep' }, '·'), ` ${card.manualsAsk.text}`);
  }

  private columns(card: CheckCard, check: Check): HTMLElement {
    const books = card.manualsAsk.quotes.map((q) =>
      h(
        'div',
        { class: 'book', 'data-testid': `quote-${q.manual}` },
        h('img', { class: 'book-edge', src: `/img/book-edge-${q.manual}.png`, alt: '' }),
        h(
          'div',
          { class: 'book-page' },
          h('div', { class: 'q-head' }, `${q.label} · p.${q.page}:`),
          h('div', { class: 'q-rule' }),
          q.quote ? h('div', { class: 'q-body' }, q.quote) : h('div', { class: 'q-body para' }, check.title),
          q.quote ? '' : h('div', { class: 'q-note' }, 'Read this page in the manual.'),
        ),
      ),
    );
    const answer = card.photoShows;
    const bridge = answer
      ? [h('div', { class: `link-line ${answer.chip.kind}`, 'aria-hidden': 'true' }), h('div', { class: `pill ${answer.chip.kind}`, 'data-testid': 'bridge' }, answer.chip.label)]
      : card.waiting
        ? [h('div', { class: 'link-line', 'aria-hidden': 'true' }), h('div', { class: 'pill waiting' }, this.s.chipWaiting)]
        : [];
    return h(
      'section',
      { class: 'cols' },
      h('article', { class: 'card card-l' }, h('h2', { class: 'band' }, this.s.sectionManualsAsk), ...books),
      ...bridge,
      h('article', { class: 'card card-r' }, h('h2', { class: 'band' }, this.s.sectionPhotoShows), ...this.photoSide(card, check)),
    );
  }

  private photoSide(card: CheckCard, check: Check): Node[] {
    const rec = this.photos.get(check.id);
    const live = this.live?.checkId === check.id ? this.live : null;
    const out: Node[] = [];
    const photoCol: Node[] = [];
    if (!rec) {
      out.push(this.dropZone(check));
    } else {
      photoCol.push(
        h(
          'div',
          { class: 'photo-wrap' },
          h('img', { src: rec.url, alt: rec.sample ? rec.sample.label : 'Your photo for this check', 'data-testid': 'photo' }),
          live?.busy ? h('div', { class: 'busy' }, h('span', { class: 'spinner' }), live.hint ? 'Hint ready · the cloud is checking…' : 'Checking the photo…') : '',
        ),
      );
      if (rec.sample) {
        const c = rec.sample.credit;
        out.push(
          h(
            'p',
            { class: 'photo-credit' },
            'Sample photo: ',
            c.author,
            ', ',
            h('a', { href: c.licenseUrl, target: '_blank', rel: 'noopener' }, c.license),
            ', ',
            h('a', { href: c.source, target: '_blank', rel: 'noopener' }, /flickr\.com/.test(c.source) ? 'Flickr' : /wikimedia\.org/.test(c.source) ? 'Wikimedia Commons' : 'source'),
            c.changes ? ` (${c.changes})` : '',
          ),
        );
      }
    }
    // Device hint: a badge on the photo while it is all there is and next to the cloud answer, always as a hint.
    const hint = live?.hint ?? null;
    const hintChip = card.hint?.chip ?? (hint ? this.chipOf(hint) : null);
    if (hintChip && rec) {
      photoCol.push(
        h(
          'div',
          { class: 'hint', 'data-testid': 'hint' },
          h('span', { class: 'chip-s' }, hintChip.label),
          h('span', null, `Hint from this computer (Gemma 4)${live?.hintMs ? ` · ${(live.hintMs / 1000).toFixed(1)} s` : ''} — not the verdict`),
        ),
      );
    }
    if (photoCol.length) out.splice(0, 0, h('div', { class: 'photo-col' }, ...photoCol));
    if (rec) {
      const kind = card.photoShows?.chip.kind ?? null;
      out.push(
        h(
          'div',
          { class: 'verdicts', role: 'group', 'aria-label': 'Verdict from the cloud (read only)', 'data-testid': 'verdict' },
          ...(['shown', 'not_shown', 'not_sure'] as const).map((k) =>
            h('div', { class: `vchip${kind === k ? ` on ${k}` : ''}`, 'aria-current': kind === k ? 'true' : null }, k === 'shown' ? this.s.chipShown : k === 'not_shown' ? this.s.chipNotShown : this.s.chipNotSure),
          ),
        ),
      );
      if (card.photoShows) out.push(h('p', { class: 'reason' }, h('b', null, 'Reason:'), ' ', card.photoShows.reason));
      if (card.waiting) out.push(h('p', { class: 'waiting', 'data-testid': 'waiting' }, card.waiting));
      if (card.photoShows || card.waiting) {
        const rel = card.photoShows
          ? card.hint
            ? card.hint.chip.kind === card.photoShows.chip.kind
              ? 'device hint matched'
              : 'device hint differed — the cloud counts'
            : this.d.device.showHint
              ? 'no device hint this time'
              : 'no device hint (Gemma 4 is off)'
          : 'no verdict yet';
        const firstPage = check.car_page !== null ? ['car manual', check.car_page] : ['seat manual', check.seat_page];
        out.push(
          h(
            'div',
            { class: 'srcrow' },
            h('div', { class: 'src-badge', 'data-testid': 'source' }, svg(ICON_CLOUD), h('b', null, card.photoShows ? 'Verdict from the cloud' : 'Waiting for the cloud'), ` • ${rel}`),
            h('div', { class: 'src-div', 'aria-hidden': 'true' }),
            // No-break space: the badge is a flex box, where a plain trailing space before <b> collapses ("manualp.60").
            h('div', { class: 'page-badge' }, `${firstPage[0]} `, h('b', null, `p.${firstPage[1]}`)),
          ),
        );
      }
    }
    if (this.notice) out.push(h('p', { class: 'notice' }, this.notice));
    const st = this.flow ? current(this.flow) : undefined;
    if (this.flow?.notice && this.flow.notice !== 'locked' && st?.status === 'waiting_photo') out.push(h('p', { class: 'notice' }, `The photo could not be checked (${this.flow.notice}). Try again.`));
    if (this.flow?.notice === 'locked') out.push(h('p', { class: 'notice', 'data-testid': 'locked-notice' }, this.s.lockedHint));
    return out;
  }

  private chipOf(v: Verdict) {
    return v.result === 'SHOWN' ? { kind: 'shown', label: this.s.chipShown } : v.result === 'NOT_SHOWN' ? { kind: 'not_shown', label: this.s.chipNotShown } : { kind: 'not_sure', label: this.s.chipNotSure };
  }

  private dropZone(check: Check): HTMLElement {
    const topic = topicOf(check);
    const samples = (topic ? this.d.samples[topic] : undefined) ?? [];
    const zone = h(
      'div',
      { class: 'drop', 'data-testid': 'drop' },
      h('div', { class: 'drop-h' }, 'Take or upload a photo of this part'),
      h('div', { class: 'drop-s' }, 'Point the camera at what the manuals ask for, or drop a photo here.'),
      h('button', { class: 'small-btn primary', 'data-testid': 'upload', onclick: () => this.fileInput.click() }, 'Choose a photo'),
      samples.length
        ? h(
            'div',
            { class: 'samples' },
            ...samples.map((sm, i) =>
              h(
                'button',
                { class: 'sample', 'data-testid': `sample-${i}`, title: `${sm.label} — ${sm.credit.author}, ${sm.credit.license}`, onclick: () => void this.usePhoto(photoFromUrl(`/samples/${sm.file}`), { sample: sm, label: sm.label }) },
                h('img', { src: `/samples/${sm.file}`, alt: '' }),
                h('span', null, `Sample: ${sm.label}`),
              ),
            ),
          )
        : '',
    );
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('over');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      const f = e.dataTransfer?.files?.[0];
      if (f) void this.usePhoto(preparePhoto(f), { label: f.name });
    });
    return zone;
  }

  private actions(card: CheckCard): HTMLElement {
    const step = this.flow ? current(this.flow) : undefined;
    const rec = step ? this.photos.get(step.checkId) : undefined;
    const busy = this.live?.busy && this.live.checkId === step?.checkId;
    let primary: HTMLElement;
    const btn = (label: string, fn: () => void, testid: string) => h('button', { class: 'btn btn-main', onclick: fn, 'data-testid': testid }, label);
    if (busy || step?.status === 'checking') primary = h('button', { class: 'btn btn-main', disabled: true }, 'Checking…');
    else if (card.actions.includes('next')) primary = btn(this.s.btnNext, () => this.next(), 'next');
    else if (card.actions.includes('ask_consent')) primary = btn('Send this photo to the cloud', () => void this.retryCloud(true), 'ask-consent');
    else if (card.actions.includes('retry_cloud')) primary = btn(this.s.retryCloud, () => void this.retryCloud(false), 'retry-cloud');
    else if (card.actions.includes('retake') && rec) primary = btn(this.s.btnRetake, () => this.retake(), 'retake');
    else if (step?.status === 'shown') primary = btn('See the summary', () => this.next(), 'summary');
    else primary = btn(this.s.btnTakePhoto, () => this.fileInput.click(), 'take-photo');
    // "Next" stays visible but locked until the cloud says Shown (the step machine refuses it).
    const lockedNext =
      !card.actions.includes('next') && step?.status !== 'shown'
        ? h('button', { class: 'btn btn-alt', 'data-testid': 'next-locked', title: this.s.lockedHint, onclick: () => this.tryNext() }, svg(ICON_LOCK), ' ', this.s.btnNext)
        : '';
    return h(
      'nav',
      { class: 'actions' },
      primary,
      card.actions.includes('where_to_look') || !rec ? h('button', { class: 'btn btn-alt', 'data-testid': 'where-to-look', onclick: () => this.openGuide() }, this.s.btnWhereToLook) : lockedNext,
      h('button', { class: 'tech', 'data-testid': 'technician', onclick: () => this.toTechnician() }, this.s.sendToTechnician),
    );
  }

  private guideDrawer(): Node[] {
    const dr = this.drawer!;
    const check = this.flow!.pack.checks.find((c) => c.id === dr.checkId)!;
    const dev = this.d.device;
    const a = dr.answer;
    const examples = ['What exactly has to be in this photo?', 'Which page says this?', 'Can I skip this photo?'];
    let answerBox: Node | string = '';
    if (dr.asking) answerBox = h('div', { class: 'answer' }, h('span', { class: 'who' }, 'Thinking on this computer…'), h('span', { class: 'spinner', style: 'border-color:#ccc;border-top-color:#134f79;display:inline-block' }));
    else if (a) {
      const who =
        a.kind === 'model'
          ? `Answered on this computer · Gemini Nano (Gemma 4) · ${((dr.answerMs ?? 0) / 1000).toFixed(1)} s · no cloud call`
          : a.kind === 'fixed'
            ? 'Fixed answer · this guide does not answer that'
            : a.why === 'no_gemma4'
              ? 'From the pack · free-text answers need Gemma 4 on this computer'
              : a.rejected === 'out_of_scope'
                ? 'From the pack · the guide only explains this check'
                : 'From the pack';
      answerBox = h('div', { class: `answer${a.kind === 'fixed' ? ' fixed' : ''}`, 'data-testid': 'guide-answer', 'data-kind': a.kind }, h('span', { class: 'who' }, who), a.text);
    }
    const input = h('input', { id: 'guide-q', type: 'text', maxlength: '300', value: dr.question, placeholder: 'Ask what this check needs to see', 'data-testid': 'guide-q', oninput: (e: Event) => (dr.question = (e.target as HTMLInputElement).value) });
    const form = h(
      'form',
      { class: 'ask', onsubmit: (e: Event) => (e.preventDefault(), void this.ask(dr.question)) },
      input,
      h('button', { type: 'submit', disabled: dr.asking, 'data-testid': 'guide-ask' }, 'Ask'),
    );
    return [
      h('div', { class: 'drawer-back', onclick: () => ((this.drawer = null), this.render()) }),
      h(
        'aside',
        { class: 'drawer', role: 'dialog', 'aria-label': this.s.btnWhereToLook, 'data-testid': 'guide' },
        h('button', { class: 'close', 'aria-label': 'Close', onclick: () => ((this.drawer = null), this.render()) }, '×'),
        h('h2', null, this.s.btnWhereToLook),
        h('p', { class: 'sub' }, check.title),
        h('div', { class: 'must' }, `${this.s.whereToLookIntro} ${check.photo_must_show}`, h('span', { class: 'pgref' }, formatPageRef(this.s, check.seat_page, check.car_page))),
        h('label', { for: 'guide-q' }, 'Ask about this check'),
        form,
        h('div', { class: 'examples' }, ...examples.map((q) => h('button', { type: 'button', onclick: () => void this.ask(q) }, q))),
        answerBox,
        h(
          'p',
          { class: 'foot' },
          dev.kind === 'gemma4'
            ? 'Answers are written on this computer by Chrome’s built-in Gemini Nano (Gemma 4) through Firebase AI Logic, from this pack’s checks only — no manual text, no network. Questions about the front seat, a crash, weight, height or age, belt locking, another car, changing parts or skipping a photo always get the same fixed answer: the manuals or a certified technician.'
            : 'Without Gemma 4 on this computer the guide shows only what the check asks and its pages. Questions about the front seat, a crash, weight, height or age, belt locking, another car, changing parts or skipping a photo always get the same fixed answer.',
        ),
      ),
    ];
  }

  // ── summary

  private summaryScreen(): Node[] {
    const flow = this.flow;
    if (!flow) return [];
    const items = checkStrip(flow, this.s);
    const allShown = flow.steps.every((s) => s.status === 'shown' || s.status === 'not_used');
    const D = this.pair;
    const text = technicianText(flow, { seat: D.display.seat, car: D.display.car, position: D.display.position, child: `${D.display.child}, ${DIRECTION_TEXT[this.direction]}` }, this.s);
    const reminders = reminderList(flow.pack, this.s);
    const ta = h('textarea', { class: 'summary-text', readonly: true, 'data-testid': 'tech-summary' }, text);
    return [
      h('h1', { class: 'title', 'data-testid': 'summary-title' }, flow.handoff ? 'Summary for a certified technician' : 'Summary'),
      h(
        'section',
        { class: 'panel' },
        h(
          'div',
          { class: 'box' },
          h('h2', null, `${items.length} checks · ${this.installPath ? PATH_TEXT[this.installPath] : ''}`),
          h(
            'ul',
            { class: 'list' },
            ...items.map((it) =>
              h(
                'li',
                null,
                h('span', { class: 'n' }, String(it.number)),
                h('span', { class: 't' }, it.title),
                h('span', { class: 'p' }, it.pageRef),
                h('span', { class: `chip ${it.chip?.kind ?? it.status}` }, it.chip?.label ?? (it.status === 'technician' ? 'Technician' : it.status === 'shown' ? this.s.chipShown : 'No answer')),
              ),
            ),
          ),
          h('p', null, allShown ? this.s.allChecksShown : flow.handoff ? 'The checks marked “Technician” go to a certified technician with the summary on the right.' : 'Some checks have no cloud “Shown” yet.'),
          reminders.length
            ? [h('h3', null, 'Check these yourself with your child in the seat'), h('p', null, 'No photo of an empty seat can show these, so they get no verdict:'), h('ul', { class: 'list reminders' }, ...reminders.map((r) => h('li', null, h('span', { class: 't' }, r.text), h('span', { class: 'p' }, r.pageRef))))]
            : '',
        ),
        h(
          'div',
          { class: 'box' },
          h('h2', null, this.s.sendToTechnician),
          h('p', null, 'A plain summary of the checks, pages and cloud notes. Photos are not included.'),
          ta,
          h(
            'div',
            { class: 'row-btns' },
            h('button', { class: 'small-btn primary', 'data-testid': 'copy-summary', onclick: (e: Event) => void navigator.clipboard?.writeText(text).then(() => ((e.target as HTMLButtonElement).textContent = 'Copied')) }, 'Copy summary'),
            h('a', { class: 'small-btn', href: mailtoLink(text), style: 'display:inline-flex;align-items:center;text-decoration:none', 'data-testid': 'email-summary' }, 'Email it'),
            h('a', { href: TECH_FINDER_URL, target: '_blank', rel: 'noopener', 'data-testid': 'find-tech' }, 'Find a car seat inspection near you (NHTSA)'),
          ),
          h('div', { class: 'row-btns' }, h('button', { class: 'small-btn', 'data-testid': 'restart', onclick: () => this.restart() }, 'Start over')),
          h('p', { class: 'fine' }, `Cloud requests in this session: ${this.cloudCalls}.`),
        ),
      ),
    ];
  }
}
