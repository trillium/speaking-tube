/**
 * Keeps the voice from answering, by itself, the person's turn right after a read-back, whole or cut. The
 * app decides what a yes does; a voice that answers first sometimes says a message went when
 * nothing was sent. The turn is still heard and passed to the app, and once the app has decided,
 * the voice speaks the app's own words, or answers the turn itself when the app had none.
 */
export class Hold {
  #armed = false;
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
  }

  /** The person's turn ended. */
  turnEnded(): void {
    this.#told = false;
    if (!this.#armed) return;
    this.#armed = false;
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
   * A changed message is a new offer, and runs. After a yes the app has spoken, so it is stale: refused.
   */
  refuseOffer(fromHeld: boolean): boolean {
    if (!fromHeld || !this.#told) return false;
    this.#owed = true;
    return true;
  }

  /** The voice made an offer: its read-back answers the person, so a reply asked for earlier is not needed. */
  offerMade(): void {
    this.#offers++;
  }

  /** For a reply asked for now: false once an offer has been made since. */
  replyStillWanted(): () => boolean {
    const then = this.#offers;
    return () => this.#offers === then;
  }

  /** The app decided (or took too long). True when the voice has not been given words to say. */
  release(told = false): boolean {
    const was = this.#holding;
    if (was) this.#told = told;
    this.#holding = false;
    return was;
  }

  get holding(): boolean {
    return this.#holding;
  }
}
