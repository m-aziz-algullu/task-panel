import type { MessageKey } from "@/i18n/translate";

/**
 * Something a person asked for can't go ahead. `key` is the message to show them,
 * in their own language. Thrown inside a transaction it also undoes the rest.
 */
export class UserError extends Error {
  constructor(readonly key: MessageKey) {
    super(key);
    this.name = "UserError";
  }
}
