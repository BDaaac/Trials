/**
 * Кэш с вытеснением давно не использованных записей.
 * Использованием считается и запись, и чтение: прочитанная запись становится самой свежей.
 */
export class RecentCache {
  #limit;
  #items = new Map();

  constructor(limit) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit');
    this.#limit = limit;
  }

  get size() {
    return this.#items.size;
  }

  get(key) {
    return this.#items.get(key);
  }

  set(key, value) {
    this.#items.delete(key);
    this.#items.set(key, value);
    if (this.#items.size > this.#limit) {
      this.#items.delete(this.#items.keys().next().value);
    }
  }
}
