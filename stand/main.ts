// Test stand wiring (no product design). Shows the verdict and where it was computed.
import { initFirebase } from '../src/firebase/init';
import { createTwoManuals } from '../src/app';
import { DeviceModelError, type PhotoInput } from '../src/device/photoCheck';
import type { DeviceModelInfo } from '../src/device/modelFingerprint';
import { SAMPLE_PACK } from './samplePack';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const log = (s: string) => {
  $('log').textContent += `${new Date().toISOString()} ${s}\n`;
};

async function fileToPhoto(file: File): Promise<PhotoInput> {
  if (file.type !== 'image/jpeg' && file.type !== 'image/png') throw new Error(`unsupported type ${file.type}`);
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { mimeType: file.type, base64: btoa(bin) };
}

async function main() {
  const services = await initFirebase();
  const tm = createTwoManuals(services);
  $('env').textContent =
    `uid ${services.uid ?? 'offline'} · approach ${services.config.deviceApproach} · ` +
    `cloud model ${services.config.cloudCheckModel} · RC sources ${JSON.stringify(services.configSources)}`;

  const sel = $<HTMLSelectElement>('check');
  for (const c of SAMPLE_PACK.checks) sel.add(new Option(`${c.id}${c.safety_tag ? ' [safety]' : ''}`, c.id));

  let model: DeviceModelInfo = await tm.deviceModel();
  const refresh = async () => {
    model = await tm.deviceModel();
    $('status').textContent = `${model.status} · model ${model.kind} · tokens ${model.tokens ?? '—'} · hint ${model.showHint ? 'on' : 'off'}`;
    $('banner').textContent = model.flagBanner ? services.strings.deviceEnableGemma4 : '';
  };
  await refresh();

  $('start').onclick = async () => {
    try {
      await tm.device.prepare((p) => ($('progress').textContent = `${Math.round(p * 100)}%`));
      log('on-device model ready');
    } catch (e) {
      log(`prepare failed: ${e instanceof DeviceModelError ? e.code : String(e)}`);
    }
    await refresh();
  };

  $('run').onclick = async () => {
    const file = $<HTMLInputElement>('photo').files?.[0];
    const check = SAMPLE_PACK.checks.find((c) => c.id === sel.value);
    if (!file || !check) return log('pick a check and a photo');
    const t0 = performance.now();
    $('hint').textContent = '—';
    try {
      const photo = await fileToPhoto(file);
      const r = await tm.router.check(check, photo, {
        cloudConsent: $<HTMLInputElement>('consent').checked,
        device: model,
        onHint: (h) => {
          $('hint').textContent = `${h.result} (${Math.round(performance.now() - t0)} ms)`;
        },
      });
      $('final').textContent = r.final ? r.final.result : `waiting for the cloud (${r.heldReason ?? '?'})`;
      $('source').textContent = r.final ? r.final.source : '—';
      $('route').textContent = r.route + (r.hintError ? ` · hint: ${r.hintError}` : '');
      $('out').textContent = JSON.stringify(r, null, 2);
      log(`${check.id}: ${r.final?.result ?? 'pending'} via ${r.route} in ${Math.round(performance.now() - t0)} ms`);
    } catch (e) {
      log(`check failed: ${e instanceof DeviceModelError ? `${e.code} — ${e.message}` : String(e)}`);
    }
  };
}

main().catch((e) => log(`init failed: ${String(e)}`));
