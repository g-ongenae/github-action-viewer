import type { RepositoryView } from '../core/snapshot.ts';
import { element, reconcile, setAttribute, setText } from './dom.ts';
import { plural } from './format.ts';
import { visibilityIcon } from './icons.ts';

const STORAGE_KEY = 'github-action-viewer.hidden-repositories';

interface RepositoryCount {
  readonly name: string;
  readonly count: number;
}

export class RepositoryFilter {
  readonly #list: HTMLElement;
  readonly #all: HTMLButtonElement;
  readonly #onSelect: (name: string | null) => void;
  readonly #onToggle: (name: string, visible: boolean) => void;
  #storage: Storage | null;
  #hidden = new Set<string>();
  #renderedHidden: ReadonlySet<string> | null = null;
  #renderedSelection: string | null = null;
  #repositories: readonly RepositoryView[] | null = null;
  #counts: readonly RepositoryCount[] = [];

  constructor(
    document: Document,
    storage: Storage | null,
    onSelect: (name: string | null) => void,
    onToggle: (name: string, visible: boolean) => void,
  ) {
    const list = document.getElementById('repository-filter-list');
    const all = document.getElementById('all-repositories');
    if (list === null || !(all instanceof HTMLButtonElement)) {
      throw new Error('The page has no repository filter elements.');
    }
    this.#list = list;
    this.#all = all;
    this.#storage = storage;
    this.#onSelect = onSelect;
    this.#onToggle = onToggle;
    this.#all.addEventListener('click', () => {
      this.#onSelect(null);
    });
    this.reload();
  }

  visible(repositories: readonly RepositoryView[]): readonly RepositoryView[] {
    return this.#hidden.size === 0
      ? repositories
      : repositories.filter(({ fullName }) => this.isVisible(fullName));
  }

  isVisible(name: string): boolean {
    return !this.#hidden.has(name.toLowerCase());
  }

  concerns(event: StorageEvent): boolean {
    return event.key === STORAGE_KEY || event.key === null;
  }

  reload(): void {
    if (this.#storage !== null) {
      try {
        const saved: unknown = JSON.parse(this.#storage.getItem(STORAGE_KEY) ?? '[]');
        this.#hidden = new Set(
          Array.isArray(saved)
            ? saved
                .filter((name): name is string => typeof name === 'string')
                .map((name) => name.toLowerCase())
            : [],
        );
      } catch {
        // Keep the current preference when storage cannot be read.
      }
    }
  }

  update(repositories: readonly RepositoryView[], selected: string | null): void {
    if (repositories !== this.#repositories) {
      this.#repositories = repositories;
      this.#counts = repositories
        .map(({ fullName, lines }) => ({
          name: fullName,
          count: new Set(lines.flatMap(({ runs }) => runs.map(({ id }) => id))).size,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } else if (this.#hidden === this.#renderedHidden && selected === this.#renderedSelection) {
      return;
    }
    this.#renderedHidden = this.#hidden;
    this.#renderedSelection = selected;
    setAttribute(this.#all, 'aria-pressed', String(selected === null));

    reconcile(
      this.#list,
      this.#counts,
      ({ name }) => name.toLowerCase(),
      () => this.#createRow(),
      (row, { name, count }) => {
        const button = row.querySelector('.repository-select');
        const eye = row.querySelector('.repository-visibility');
        const label = row.querySelector('.repository-filter-name');
        const badge = row.querySelector('.filter-count');
        if (button === null || eye === null || label === null || badge === null) {
          return;
        }
        const visible = this.isVisible(name);
        setText(label, name);
        setText(badge, String(count));
        setAttribute(
          button,
          'aria-label',
          `Show activity for ${name}, ${plural(count, 'workflow run')}`,
        );
        setAttribute(button, 'aria-pressed', String(name.toLowerCase() === selected));
        setAttribute(eye, 'aria-label', `Show ${name} in All repositories`);
        setAttribute(eye, 'aria-pressed', String(visible));
        setAttribute(eye, 'title', `${visible ? 'Hide' : 'Show'} ${name} in All repositories`);
        row.classList.toggle('repository-is-hidden', !visible);
      },
    );
  }

  #createRow(): HTMLElement {
    const row = element('li', 'repository-filter-row');
    const button = element('button', 'repository-select');
    button.type = 'button';
    button.setAttribute('aria-controls', 'repositories');
    const name = element('span', 'repository-filter-name');
    const count = element('span', 'filter-count');
    button.append(name, count);
    button.addEventListener('click', () => {
      this.#onSelect(name.textContent);
    });
    const eye = element('button', 'repository-visibility');
    eye.type = 'button';
    eye.append(visibilityIcon());
    eye.addEventListener('click', () => {
      this.#toggle(name.textContent);
    });
    row.append(button, eye);
    return row;
  }

  #toggle(name: string): void {
    this.reload();
    const wasVisible = this.isVisible(name);
    const key = name.toLowerCase();
    const hidden = new Set(this.#hidden);
    if (wasVisible) {
      hidden.add(key);
    } else {
      hidden.delete(key);
    }
    this.#hidden = hidden;
    try {
      this.#storage?.setItem(STORAGE_KEY, JSON.stringify([...hidden]));
    } catch {
      this.#storage = null;
    }
    this.#onToggle(name, !wasVisible);
  }
}
