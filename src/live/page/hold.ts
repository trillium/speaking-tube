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

  /** A read-back ended, whole or cut: the person's next turn is the answer to it. */
  readBackSpoken(): void {
    this.#armed = true;
  }

  /** The person's turn ended. */
  turnEnded(): void {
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

  /**
   * The voice calls a tool. During the hold that can only be the reply being cancelled, which the
   * speech server still delivers: it is refused, and the reply that follows it is cancelled too.
   */
  refusesTool(): boolean {
    if (!this.#holding) return false;
    this.#owed = true;
    return true;
  }

  /** The app decided (or took too long). True when the voice has not been given words to say. */
  release(): boolean {
    const was = this.#holding;
    this.#holding = false;
    return was;
  }

  get holding(): boolean {
    return this.#holding;
  }
}
