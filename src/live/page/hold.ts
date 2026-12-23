import { OFFER_MS } from "../limits.ts";

/**
 * Keeps the voice from answering, by itself, the person's turn when a yes to the last offer still
 * gets an answer from the app: right after a read-back, whole or cut, and after an offer that ended
 * unsent, for as long as a yes still gets "Nothing was sent". The app decides what a yes does; a
 * voice that answers first sometimes says a message went when nothing was sent. The turn is still
 * heard and passed to the app, and once the app has decided, the voice speaks the app's own words,
 * or answers the turn itself when the app had none.
 */
export class Hold {
  #armed = false;
  /** Until when the app still answers a yes with "Nothing was sent"; set when an offer ends unsent. */
  #yesUntil: number | undefined;
  #holding = false;
  /** A tool call was refused: the next reply is its continuation. The SDK merges several into one. */
  #owed = false;
  /** A reply was cancelled and its response has not finished: its sound may still be arriving. */
  #cancelling = false;
  /** The app answered the held turn with words of its own, so any offer the cancelled reply makes is stale. */
  #told = false;
  #offers = 0;

  /** A read-back ended, whole or cut: the person's next turn is the answer to it. */
  readBackSpoken(): void {
    this.#armed = true;
    this.#yesUntil = undefined;
  }

  /**
   * An offer ended unsent, but a yes to it still gets "Nothing was sent" from the app for OFFER_MS.
   * The window is counted from the first call, so re-arming after each turn does not stretch it past
   * the app's; `fresh` starts it anew for an offer that has just expired.
   */
  awaitYes(fresh = false, now = Date.now()): void {
    if (fresh || this.#yesUntil === undefined) this.#yesUntil = now + OFFER_MS;
    this.#armed = true;
  }

  /** The person's turn ended. */
  turnEnded(now = Date.now()): void {
    this.#told = false;
    if (!this.#armed) return;
    this.#armed = false;
    // A yes this late meets no "Nothing was sent", so the voice may answer it.
    if (this.#yesUntil !== undefined && now >= this.#yesUntil) return;
    this.#holding = true;
  }

  /** The offer ended some other way, so no answer is being waited for. */
  offerEnded(): void {
    this.#armed = false;
  }

  /** The speech server began a reply of its own: true when it must be cancelled. */
  mustCancelReply(): boolean {
    if (this.#owed) this.#owed = false;
    else if (!this.#holding) return false;
    this.#cancelling = true;
    return true;
  }

  /** The cancelled reply's response ended. */
  replyDone(): void {
    this.#cancelling = false;
  }

  /**
   * Nothing the voice says on its own may be played: the speech server makes a reply's first sound
   * before it handles the cancel, so the page mutes until the app's words are due.
   */
  get silent(): boolean {
    return this.#holding || this.#owed || this.#cancelling;
  }

  /** A tool call now can only come from the reply being cancelled. */
  fromHeldReply(): boolean {
    return this.#holding || this.#cancelling;
  }

  /**
   * That reply's tool call must not run, and the speech server still delivers it: the reply that
   * follows it is cancelled too.
   */
  refuseTool(): void {
    this.#owed = true;
  }

  /**
   * An offer to send words from the cancelled reply, asked after the person's words reached the app.
   * A changed message is a new offer, and runs. After a yes the app has spoken, so it is stale:
   * refused. So is one asked while the app has not answered yet, since the hold's words may still come.
   */
  refuseOffer(fromHeld: boolean): boolean {
    if (!fromHeld || !(this.#told || this.#holding)) return false;
    this.#owed = true;
    return true;
  }

  /**
   * The voice asks to offer words to send. True when the call may run: it is counted, since the app
   * answers the person with it, run or refused, so a reply asked for earlier is not needed.
   */
  offerAsked(fromHeld: boolean): boolean {
    if (this.refuseOffer(fromHeld)) return false;
    this.#offers++;
    return true;
  }

  /** For a reply asked for now: false once an offer has been made since. */
  replyStillWanted(): () => boolean {
    const then = this.#offers;
    return () => this.#offers === then;
  }

  /**
   * The app decided (or took too long). True when the voice has not been given words to say. Words
   * that come after the hold timed out still count as told for the rest of the turn.
   */
  release(told = false): boolean {
    const was = this.#holding;
    if (told) this.#told = true;
    this.#holding = false;
    return was;
  }

  get holding(): boolean {
    return this.#holding;
  }
}
