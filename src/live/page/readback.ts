/**
 * How a read-back ends when the person starts to speak. A yes comes quickly after "Send it?", often
 * before the quiet that settles the read-back has run out: if the voice has finished and no sound is
 * coming out, the read-back was heard whole. Speech over words still being said, or before the voice
 * has finished writing them, cuts it off.
 */
export function endOfReadBack(
  state: { generated: boolean },
  soundComingOut: boolean,
): "spoken" | "cut" {
  return state.generated && !soundComingOut ? "spoken" : "cut";
}
