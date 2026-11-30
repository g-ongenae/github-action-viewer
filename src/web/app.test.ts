// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PagePayload } from '../server/payload.ts';
import { App } from './app.ts';
import type { WatchListApi } from './watch-list-api.ts';
import {
  configStatus,
  heartbeat,
  iso,
  lineIn,
  lineView,
  MemoryStorage,
  NOW,
  PAGE_SKELETON,
  payload,
  prLine,
  repositoryView,
  runView,
} from './test-fixtures.ts';

let now = NOW;
let app: App;
let storage: MemoryStorage;

const api: WatchListApi = {
  catalogue: () => Promise.resolve({ ok: true, value: { repositories: [], complete: true } }),
  add: () => Promise.resolve({ ok: false, message: 'Not in this test.' }),
  remove: () => Promise.resolve({ ok: false, message: 'Not in this test.' }),
};

beforeEach(() => {
  now = NOW;
  storage = new MemoryStorage();
  document.body.innerHTML = PAGE_SKELETON;
  app = new App(document, () => now, api, storage);
});

const text = (selector: string): string | null =>
  document.querySelector(selector)?.textContent ?? null;
/** The relative time shown for the last check (without its hidden exact time). */
const checked = (): string | null => text('.status-checked time span');

describe('App', () => {
  it('starts connecting', () => {
    expect(text('.connection-label')).toBe('Connecting…');
    expect(text('.empty-title')).toBe('Connecting…');
  });

  it('updates the last check from heartbeats and keeps it ticking', () => {
    app.setConnection('live');
    app.setPayload(
      payload([repositoryView('o/r', [lineIn('success')])], { lastCheckedAt: iso(5) }),
    );
    expect(checked()).toBe('5 min ago');

    app.applyHeartbeat(heartbeat({ lastCheckedAt: iso(0.5) }));
    expect(checked()).toBe('30 s ago');

    now += 20_000;
    app.render();
    expect(checked()).toBe('50 s ago');
  });

  it('shows the slowed-down interval that a heartbeat reports', () => {
    app.setPayload(payload([]));
    app.applyHeartbeat(
      heartbeat({ pollInterval: { baseSeconds: 15, currentSeconds: 45, reason: 'budget' } }),
    );
    expect(text('.notice-title')).toBe(
      'Checking every 45 s instead of every 15 s, to save GitHub API quota.',
    );
    // A newer payload carries its own values.
    app.setPayload(payload([]));
    expect(document.querySelector('.notice')).toBeNull();
  });

  it('announces finished lines and connection changes', () => {
    app.setConnection('live');
    app.setPayload(payload([repositoryView('o/r', [lineIn('in_progress')])]));
    expect(text('#announcer')).toBe('');
    app.setPayload(payload([repositoryView('o/r', [lineIn('failure')])]));
    expect(text('#announcer')).toBe('o/r main failed.');

    app.setConnection('reconnecting');
    app.setConnection('disconnected');
    expect(text('#announcer')).toBe('Connection to the viewer lost; retrying.');
    expect(text('.connection-label')).toBe('Disconnected');
    app.setConnection('live');
    expect(text('#announcer')).toBe('Reconnected.');
  });

  it('offers to add repositories once the server allows it, with the list it publishes', () => {
    const opener = document.querySelector<HTMLButtonElement>('#add-repository');
    expect(opener?.hidden).toBe(true);

    app.setPayload(payload([], { config: configStatus({ maintainedRepositories: ['o/added'] }) }));
    expect(opener?.hidden).toBe(false);
    opener?.click();
    expect(document.querySelector('dialog')?.open).toBe(true);
    expect(text('.maintained-name')).toBe('o/added');

    app.setPayload(payload([], { config: configStatus({ editing: 'off' }) }));
    expect(opener?.hidden).toBe(true);
  });

  describe('status filter', () => {
    const chip = (label: string): HTMLButtonElement => {
      const found = [...document.querySelectorAll<HTMLButtonElement>('.filter')].find(
        (button) => button.querySelector('.filter-label')?.textContent === label,
      );
      if (found === undefined) {
        throw new Error(`No ${label} chip`);
      }
      return found;
    };
    const refs = (): string[] =>
      [...document.querySelectorAll('.line-ref')].map((ref) => ref.textContent);
    const showAll = (): HTMLButtonElement | null =>
      document.querySelector<HTMLButtonElement>('.filter-all');
    const busy = payload([
      repositoryView('o/r', [
        lineIn('in_progress'),
        prLine(1, { runs: [runView({ state: 'failure' })] }),
        prLine(2, { runs: [runView({ state: 'success' })] }),
      ]),
    ]);

    afterEach(() => {
      history.replaceState(null, '', '/');
    });

    it('stays hidden until there are lines to filter', () => {
      expect(document.querySelector<HTMLElement>('#filters')?.hidden).toBe(true);
      app.setPayload(payload([]));
      expect(document.querySelector<HTMLElement>('#filters')?.hidden).toBe(true);
      app.setPayload(busy);
      expect(document.querySelector<HTMLElement>('#filters')?.hidden).toBe(false);
    });

    it('counts the lines of each status', () => {
      app.setPayload(busy);
      expect(
        [...document.querySelectorAll('.filter:not(.filter-done)')].map((button) => [
          button.querySelector('.filter-label')?.textContent,
          button.querySelector('.filter-count')?.textContent,
          button.classList.contains('filter-is-empty'),
        ]),
      ).toEqual([
        ['Running', '1', false],
        ['Failed', '1', false],
        ['Waiting', '0', true],
        ['Passed', '1', false],
        ['Other', '0', true],
      ]);
    });

    it('toggles statuses, keeps them in the address, and shows all again', () => {
      app.setPayload(busy);
      expect(showAll()?.getAttribute('aria-pressed')).toBe('true');

      chip('Failed').click();
      expect(chip('Failed').getAttribute('aria-pressed')).toBe('true');
      expect(refs()).toEqual(['#1']);
      expect(location.search).toBe('?status=failed');
      expect(showAll()?.getAttribute('aria-pressed')).toBe('false');

      chip('Running').click();
      expect(refs()).toEqual(['main', '#1']);
      expect(location.search).toBe('?status=running,failed');

      chip('Failed').click();
      expect(refs()).toEqual(['main']);

      showAll()?.focus();
      showAll()?.click();
      expect(refs()).toEqual(['main', '#1', '#2']);
      expect(location.search).toBe('');
      expect(chip('Running').getAttribute('aria-pressed')).toBe('false');
      expect(document.activeElement).toBe(showAll());
    });

    it('says what a change of the filter leaves on the page', () => {
      app.setPayload(busy);
      chip('Failed').click();
      expect(text('#announcer')).toBe('Showing 1 of 3 lines.');
      chip('Failed').click();
      expect(text('#announcer')).toBe('Showing all 3 lines.');
      chip('Waiting').click();
      expect(text('#announcer')).toBe('No line matches the filter; 3 lines hidden.');
    });

    it('keeps the focus near a line that stops matching', () => {
      app.setPayload(busy);
      chip('Running').click();
      const link = document.querySelector<HTMLElement>('.line-ref a');
      link?.focus();
      expect(document.activeElement).toBe(link);

      app.setPayload(
        payload([
          repositoryView('o/r', [
            lineIn('success'),
            prLine(1, { runs: [runView({ state: 'failure' })] }),
            prLine(2, { runs: [runView({ state: 'success' })] }),
          ]),
        ]),
      );
      expect(refs()).toEqual([]);
      expect(document.activeElement).toBe(chip('Running'));
    });

    it('starts from the statuses in the address', () => {
      history.replaceState(null, '', '/?status=passed');
      document.body.innerHTML = PAGE_SKELETON;
      const reloaded = new App(document, () => now);
      reloaded.setPayload(busy);
      expect(refs()).toEqual(['#2']);
      expect(chip('Passed').getAttribute('aria-pressed')).toBe('true');
    });
  });

  describe('repository filters', () => {
    afterEach(() => {
      history.replaceState(null, '', '/');
    });

    const mixed = payload([
      repositoryView('o/main', [
        lineView({ runs: [runView({ id: 1, state: 'failure' }), runView({ id: 2 })] }),
        prLine(1, { runs: [runView({ id: 2 }), runView({ id: 3, state: 'queued' })] }),
      ]),
      repositoryView('o/other', [lineIn('success')]),
    ]);
    const repoButton = (name: string, control = 'repository-select'): HTMLButtonElement => {
      const button = document.querySelector<HTMLButtonElement>(
        `#repository-filter-list [data-key="${name}"] > .${control}`,
      );
      if (button === null) {
        throw new Error(`No button for ${name}`);
      }
      return button;
    };
    const eye = (name: string): HTMLButtonElement => repoButton(name, 'repository-visibility');
    const all = (): HTMLButtonElement | null =>
      document.querySelector<HTMLButtonElement>('#all-repositories');
    const groups = (): string[] =>
      [...document.querySelectorAll('.repository-name')].map((heading) => heading.textContent);

    it('counts unique runs across statuses and keeps counts when activity is hidden', () => {
      app.setPayload(mixed);
      const main = repoButton('o/main');
      expect(main.querySelector('.filter-count')?.textContent).toBe('3');
      expect(repoButton('o/other').querySelector('.filter-count')?.textContent).toBe('1');

      document.querySelector<HTMLButtonElement>('.line-done')?.click();
      document.querySelector<HTMLButtonElement>('.filter.tone-success')?.click();
      expect(main.querySelector('.filter-count')?.textContent).toBe('3');

      const mainEye = eye('o/main');
      expect(mainEye.title).toBe('Hide o/main in All repositories');
      mainEye.focus();
      mainEye.click();
      expect(mainEye.getAttribute('aria-pressed')).toBe('false');
      expect(mainEye.title).toBe('Show o/main in All repositories');
      expect(text('#announcer')).toBe('o/main hidden in All repositories.');
      expect(document.activeElement).toBe(mainEye);
      expect(groups()).toEqual(['o/other']);

      eye('o/other').click();
      expect(groups()).toEqual([]);
      expect(text('.empty-title')).toBe('All repositories are hidden.');
      expect(text('#empty')).toContain('use its eye icon to show it here');
      expect(main.querySelector('.filter-count')?.textContent).toBe('3');

      mainEye.click();
      expect(mainEye.getAttribute('aria-pressed')).toBe('true');
      expect(text('#announcer')).toBe('o/main shown in All repositories.');
      document.querySelector<HTMLButtonElement>('.filter-all')?.click();
      expect(groups()).toEqual(['o/main']);
    });

    it('opens a repository with done lines and every status, then restores the overview filters', () => {
      app.setPayload(
        payload([
          repositoryView('o/main', [
            lineIn('failure'),
            prLine(1, { runs: [runView({ state: 'cancelled' })] }),
          ]),
          repositoryView('o/other', [lineIn('success')]),
        ]),
      );
      document.querySelector<HTMLButtonElement>('.line-done')?.click();
      const passed = document.querySelector<HTMLButtonElement>('.filter.tone-success');
      passed?.click();
      expect(groups()).toEqual(['o/other']);

      const main = repoButton('o/main');
      main.focus();
      main.click();
      expect(groups()).toEqual(['o/main']);
      expect(text('#announcer')).toBe('Showing activity for o/main.');
      expect(main.getAttribute('aria-current')).toBe('true');
      expect(all()?.getAttribute('aria-current')).toBeNull();
      expect(eye('o/main').getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement).toBe(main);
      expect(document.querySelectorAll('.line')).toHaveLength(2);
      expect(document.querySelectorAll('.line-is-done')).toHaveLength(1);
      expect(passed?.getAttribute('aria-pressed')).toBe('false');

      const failed = document.querySelector<HTMLButtonElement>('.filter.tone-failure');
      failed?.click();
      const done = document.querySelector<HTMLButtonElement>('.filter-done');
      done?.click();
      main.click();
      expect(failed?.getAttribute('aria-pressed')).toBe('true');
      expect(done?.getAttribute('aria-pressed')).toBe('false');
      done?.click();
      expect(document.querySelectorAll('.line')).toHaveLength(1);
      repoButton('o/other').click();
      expect(groups()).toEqual(['o/other']);
      expect(main.getAttribute('aria-current')).toBeNull();
      expect(location.search).toBe('?status=passed');
      all()?.click();
      expect(groups()).toEqual(['o/other']);
      expect(passed?.getAttribute('aria-pressed')).toBe('true');
      expect(document.querySelector('.filter-done')?.getAttribute('aria-pressed')).toBe('false');
      expect(all()?.getAttribute('aria-current')).toBe('true');
    });

    it('opens a hidden repository directly and changes visibility only from the eye', () => {
      app.setPayload(mixed);
      eye('o/main').click();
      repoButton('o/main').click();
      expect(groups()).toEqual(['o/main']);
      expect(eye('o/main').getAttribute('aria-pressed')).toBe('false');

      all()?.click();
      expect(groups()).toEqual(['o/other']);
      repoButton('o/main').click();
      eye('o/main').click();
      expect(groups()).toEqual(['o/main']);
      expect(eye('o/main').getAttribute('aria-pressed')).toBe('true');

      eye('o/main').click();
      expect(groups()).toEqual(['o/main']);
      expect(repoButton('o/main').getAttribute('aria-current')).toBe('true');
      all()?.click();
      expect(groups()).toEqual(['o/other']);
      expect(all()?.getAttribute('aria-current')).toBe('true');
    });

    it('keeps the open repository in view when another tab hides it from the overview', () => {
      app.setPayload(mixed);
      repoButton('o/main').click();
      const key = 'github-action-viewer.hidden-repositories';
      storage.setItem(key, '["o/main"]');
      window.dispatchEvent(new StorageEvent('storage', { key }));
      expect(groups()).toEqual(['o/main']);
      expect(eye('o/main').getAttribute('aria-pressed')).toBe('false');
      all()?.click();
      expect(groups()).toEqual(['o/other']);
    });

    it('restores overview filters if the open repository leaves the feed', () => {
      app.setPayload(mixed);
      const passed = document.querySelector<HTMLButtonElement>('.filter.tone-success');
      passed?.click();
      repoButton('o/main').click();
      expect(passed?.getAttribute('aria-pressed')).toBe('false');
      app.setPayload(payload([repositoryView('o/other', [lineIn('success')])]));
      expect(groups()).toEqual(['o/other']);
      expect(all()?.getAttribute('aria-current')).toBe('true');
      expect(passed?.getAttribute('aria-pressed')).toBe('true');
    });

    it('keeps the first line marked done visible in an open repository', () => {
      app.setPayload(mixed);
      repoButton('o/main').click();
      document.querySelector<HTMLButtonElement>('.line-done')?.click();
      expect(document.querySelectorAll('.line-is-done')).toHaveLength(1);
      expect(document.querySelector('.filter-done')?.getAttribute('aria-pressed')).toBe('true');
    });

    it('remembers hidden repositories across reloads and temporary absence from the feed', () => {
      app.setPayload(mixed);
      eye('o/main').click();
      app.setPayload(payload([]));
      app.setPayload(mixed);
      expect(groups()).toEqual(['o/other']);

      document.body.innerHTML = PAGE_SKELETON;
      const reloaded = new App(document, () => now, api, storage);
      reloaded.setPayload(mixed);
      expect(groups()).toEqual(['o/other']);
      expect(eye('o/main').getAttribute('aria-pressed')).toBe('false');
      eye('o/main').click();
      expect(groups()).toEqual(['o/main', 'o/other']);
    });

    it('applies changes from another tab and announces activity in visible repositories', () => {
      app.setPayload(
        payload([
          repositoryView('o/main', [lineIn('in_progress')]),
          repositoryView('o/other', [lineIn('in_progress')]),
        ]),
      );
      const key = 'github-action-viewer.hidden-repositories';
      storage.setItem(key, '["o/main"]');
      window.dispatchEvent(new StorageEvent('storage', { key }));
      expect(groups()).toEqual(['o/other']);
      expect(eye('o/main').getAttribute('aria-pressed')).toBe('false');

      app.setPayload(
        payload([
          repositoryView('o/main', [lineIn('failure')]),
          repositoryView('o/other', [lineIn('failure')]),
        ]),
      );
      expect(text('#announcer')).toBe('o/other main failed.');

      storage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
      expect(groups()).toEqual(['o/main', 'o/other']);
    });

    it('keeps sidebar order and focus as run counts and activity order change', () => {
      app.setPayload(mixed);
      const other = repoButton('o/other');
      other.focus();

      app.setPayload(
        payload([
          repositoryView('o/other', [
            lineView({ runs: [1, 2, 3, 4].map((id) => runView({ id })) }),
          ]),
          repositoryView('o/main', [lineIn('success')]),
        ]),
      );
      expect(groups()).toEqual(['o/other', 'o/main']);
      expect(
        [...document.querySelectorAll('.repository-filter-name')].map((label) => label.textContent),
      ).toEqual(['o/main', 'o/other']);
      expect(other.querySelector('.filter-count')?.textContent).toBe('4');
      expect(document.activeElement).toBe(other);
    });
  });

  describe('lines marked as done', () => {
    const refs = (): string[] =>
      [...document.querySelectorAll('.line-ref')].map((ref) => ref.textContent);
    const doneButton = (ref: string): HTMLButtonElement => {
      const line = [...document.querySelectorAll('.line')].find(
        (item) => item.querySelector('.line-ref')?.textContent === ref,
      );
      const button = line?.querySelector<HTMLButtonElement>('.line-done');
      if (button == null) {
        throw new Error(`No line ${ref}`);
      }
      return button;
    };
    const doneChip = (): HTMLButtonElement | null =>
      document.querySelector<HTMLButtonElement>('.filter-done');
    /** `shown`, as collected a minute after the other payloads. */
    const later = (shown: PagePayload): PagePayload => ({
      ...shown,
      snapshot: shown.snapshot && { ...shown.snapshot, generatedAt: iso(-1) },
    });
    const failedPr = prLine(1, { runs: [runView({ id: 10, state: 'failure' })] });
    const busy = payload([
      repositoryView('o/r', [lineIn('in_progress'), failedPr, prLine(2)]),
      repositoryView('o/other', [lineIn('success')]),
    ]);

    it('hides a line, leaves it out of the summary and moves the focus to the next one', () => {
      app.setConnection('live');
      app.setPayload(busy);
      expect(document.title).toBe('1 running · 1 failed · My GitHub Actions');
      expect(doneChip()?.hidden).toBe(true);

      doneButton('#1').focus();
      doneButton('#1').click();
      expect(refs()).toEqual(['main', '#2', 'main']);
      expect(document.title).toBe('1 running · My GitHub Actions');
      expect(text('#announcer')).toBe('o/r #1 marked as done.');
      expect(document.activeElement).toBe(doneButton('#2'));
      expect(doneChip()?.hidden).toBe(false);
      expect(doneChip()?.querySelector('.filter-count')?.textContent).toBe('1');
    });

    it('shows the line again when something new happens on it', () => {
      app.setPayload(busy);
      doneButton('#1').click();
      app.setPayload(busy);
      expect(refs()).toEqual(['main', '#2', 'main']);

      const rerun = prLine(1, { runs: [runView({ id: 10, state: 'in_progress', runAttempt: 2 })] });
      app.setPayload(
        later(
          payload([
            repositoryView('o/r', [lineIn('in_progress'), rerun, prLine(2)]),
            repositoryView('o/other', [lineIn('success')]),
          ]),
        ),
      );
      expect(refs()).toEqual(['main', '#1', '#2', 'main']);
      expect(doneChip()?.hidden).toBe(true);
      // Forgotten: the line is not hidden again if it goes back to how it was.
      app.setPayload(later(busy));
      expect(refs()).toEqual(['main', '#1', '#2', 'main']);
    });

    it('shows the lines marked as done with the “Done” chip, and takes them back', () => {
      app.setPayload(busy);
      doneButton('#1').click();
      doneChip()?.click();
      expect(doneChip()?.getAttribute('aria-pressed')).toBe('true');
      expect(refs()).toEqual(['main', '#1', '#2', 'main']);
      expect(doneButton('#1').getAttribute('aria-pressed')).toBe('true');
      expect(doneButton('#1').closest('.line')?.classList.contains('line-is-done')).toBe(true);
      expect(document.title).toBe('1 running · My GitHub Actions');

      doneButton('#1').click();
      expect(text('#announcer')).toBe('o/r #1 no longer done.');
      expect(doneButton('#1').getAttribute('aria-pressed')).toBe('false');
      expect(doneChip()?.hidden).toBe(true);
      expect(document.title).toBe('1 running · 1 failed · My GitHub Actions');

      // With no line done left, the chip let go: the next line marked as done hides at once.
      doneButton('#2').click();
      expect(refs()).toEqual(['main', '#1', 'main']);
    });

    it('keeps the focus on the chips when the “Done” chip goes away', () => {
      app.setPayload(busy);
      doneButton('#1').click();
      doneChip()?.focus();
      const pushed = prLine(1, { commit: { sha: 'b'.repeat(40), title: 'Fix', authorName: null } });
      app.setPayload(
        later(
          payload([
            repositoryView('o/r', [lineIn('in_progress'), pushed, prLine(2)]),
            repositoryView('o/other', [lineIn('success')]),
          ]),
        ),
      );
      expect(doneChip()?.hidden).toBe(true);
      expect(document.activeElement?.textContent).toMatch(/^Running/);
    });

    it('says when every line is done, and hands the focus to the “Done” chip', () => {
      app.setPayload(payload([repositoryView('o/r', [failedPr])]));
      doneButton('#1').focus();
      doneButton('#1').click();
      expect(refs()).toEqual([]);
      expect(text('.empty-title')).toBe('All done.');
      expect(document.activeElement).toBe(doneChip());
    });

    it('keeps the lines done across reloads and tabs', () => {
      app.setPayload(busy);
      doneButton('#1').click();

      document.body.innerHTML = PAGE_SKELETON;
      const reloaded = new App(document, () => now, api, storage);
      reloaded.setPayload(busy);
      expect(refs()).toEqual(['main', '#2', 'main']);

      // Another tab takes it back.
      storage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: 'github-action-viewer.done' }));
      expect(refs()).toEqual(['main', '#1', '#2', 'main']);
    });
  });

  it('needs the button of the page skeleton', () => {
    document.body.innerHTML = PAGE_SKELETON.replace('id="add-repository"', '');
    expect(() => new App(document)).toThrow('The page has no #add-repository button.');
  });
});
