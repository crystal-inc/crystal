---
name: "@repo/canvas-sync architecture"
description: "Architecture and API docs for @repo/canvas-sync"
globs: "packages/canvas-sync/**"
applyTo: "packages/canvas-sync/**"
---

# @repo/canvas-sync

Crystal's **local document API**, the **reconciler** that decides what sync does,
and the **Figma client** that is the API's first caller.

A pairing binds two **files**. Content on every page carries, and the pages
themselves are carried content: made, removed, renamed and reordered like
anything else the two documents hold.

Zero runtime dependencies. Nothing here imports Yjs, `@repo/workspace`, a socket,
or a host SDK — the whole package is plain objects in and plain objects out,
which is what makes every decision in canvas sync a table test.

## Layout

| Path              | Role                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `src/capability/` | The boundary: which node kinds and which properties can cross, derived from the capability registry at runtime — plus the one answer the registry has no word for, which page changes the two PORTS can carry. |
| `src/properties/` | What sync carries, what unit each property is measured in, and how close two readings must be to be the same reading. |
| `src/protocol/`   | The wire contract: versioned envelope, closed vocabulary, and the bounded parser inbound frames come through. |
| `src/observe/`    | The client half of echo suppression: a mirror of the file, patched from change events, compared per property type — and when to speak while a hand is still moving. |
| `src/reconcile/`  | The pure reconciler — three states in, operations for each side plus a new baseline out — and the PLAN of what each way of meeting would do, measured by running it. |
| `src/record/`     | What a pairing REMEMBERS: the durable record kept in the Crystal document, the bounded parser it is read back through, and the way back to the other side's file. |
| `src/session/`    | Pairings, the identity mapping, and the walk from a validated frame to one labeled document action. |
| `figma-client/`   | One client of the API: a Figma plugin built through `@crystal/universal-plugin`'s build tooling. |

Subpath exports mirror that split: `.`, `./capability`, `./properties`,
`./protocol`, `./observe`, `./reconcile`, `./record`, `./session`.

## The registry is the ceiling; the ports are the boundary

`src/capability/boundary.ts` first asks the capability registry whether a value
is available on **both** ends of the pairing. An unavailable registry cell is a
hard veto: sync never widens what either host claims it can do.

Availability is necessary, not sufficient. The registry describes host APIs;
it cannot prove that these two sync ports read, write or build a value. The
boundary therefore also records facts about this implementation:

- `SYNC_KIND_CAPABILITY`, `SYNC_PROPERTY_CAPABILITY` and
  `SYNC_STRUCTURE_CAPABILITY` translate sync concepts to registry methods;
- `SYNC_BUILDABLE_KINDS`, `SYNC_DECLARED_REFUSALS` and
  `SYNC_CONSTITUTIVE_PROPERTIES` are explicit port-level vetoes;
- `SYNC_CAPABILITY_RIDES_ON` records values carried inside another property,
  while `SYNC_CUT_CAPABILITIES` lists available capabilities deliberately cut
  by this feature, each with a reason;
- `SYNC_PAGE_STRUCTURE` and its host sets decide page operations, because the
  registry has no page capability to answer that question.

The totality tests enumerate the registry and require every available method to
be carried, ride on a carried method, or be explicitly cut. They also inspect
both real `propertiesOf` readers, so declaring a property carried without any
port reading it fails. Adding or flipping a registry row may therefore require
an edit here and in a port; the build stays red until the implementation and its
declared boundary agree.

Sync still decides nothing about what a host API can do. If the registry says a
host cannot do it, sync cannot either — it is cut and named, never approximated.
Port-level lists can only narrow that ceiling, never widen it.

Cut content is reported, not dropped: the pairing reply names each element and
the capability that refused it, and names once (not per node) the properties
this pairing cannot carry at all.

## A design system crosses as its components, never as its instances

The two tools do not report the same things, and the difference is deliberate on
Figma's side: it raises **no** change event for an instance sublayer updated
because its main component changed. Crystal does not need one either — updating a
component updates its instances by itself. So sync carries the **component** and
lets each tool propagate to its own instances.

Concretely: **a page read never descends into an instance.** An instance's
sublayers are its component's content rendered in place, so reading them would
report the same design once per use, and carrying them somewhere else would copy
a component's body into every place it is used. An instance is a LEAF here — a
placement, a binding, and the property values that describe it.

The binding is a REFERENCE, so it sits beside `parentKey` rather than among the
properties, and each side resolves it against its own document. An instance whose
component does not cross — cut, missing, being removed, or no longer the same one
on both sides — is cut and named, with a different sentence for each, because a
designer acts differently on each.

What rides across, within what the registry supports: a variant's coordinates on
its set's axes, and an instance's typed component-property values. Both keyed by
the NAME a designer typed, because the two hosts have no common key space — one
names an axis and the other mints an id for it. Per-layer instance overrides do
NOT: the registry declares `node.instanceOverrides` unavailable, because Figma
exposes an override only as the sublayer node itself while Crystal carries an
explicit layer-path model, and neither reads as the other. That loss is named
once for the pairing rather than discovered.

## The first pairing never guesses, and by default it deletes nothing

The first time two files meet there is no shared history, and every automatic
way of guessing which node is which — matching names, positions, or tree paths —
mis-pairs on a real page, where names repeat and two documents are not the same
shape. Mis-pairing is worse than not pairing: it silently moves the wrong thing.

So the two files meet in one of three ways, and every one of them ends with the
same property: **every correspondence is one the pairing CREATED, never one it
inferred.** Afterwards there is a shared history and ordinary reconciliation
takes over, keyed by a **sync key** belonging to neither side — which is what
lets a node that exists on only one side be talked about at all, and therefore
what makes creation round-trip.

- **`merge`** — the DEFAULT. Neither side is authoritative: everything each side
  holds is CREATED on the other, at its own coordinates, and nothing is deleted
  anywhere.
- **`client`** / **`document`** — one side is named authoritative and the other
  is rebuilt from it. Everything the losing side held is REMOVED.

**A PAGE's identity comes from exactly the same place, and that is the strictest
application of the rule.** `Page 1` exists in every file ever made, so matching
pages on their names looks like identity and is not — and where a mis-paired node
moves one element, a mis-paired page moves everything on it. Under a rebuild the
losing side's pages are removed and the winning side's are rebuilt; under a merge
each side's pages are created on the other. Either way every page key is one this
pairing minted while it built the page, and no `Page 1` was ever laid over
another. A page created later crosses like any other content, and the far side
reports back what it called the page it made; that report is the moment the
correspondence exists. Page keys and node keys come from one counter, so no page
key is ever also a node key.

Nothing is written into the user's file to support any of it.

### A merge is a UNION, and does not pretend to be more

There is no identity between two files that have never met, so a merge duplicates
whatever both of them hold. That is stated rather than hidden: deciding that two
elements are "the same" from their names, their coordinates or their tree paths is
precisely the guess this feature refuses. Two rectangles at the same spot in two
documents are not known to be the same rectangle.

What makes the duplication liveable is that **a page is carried content**. A page
one side holds does not exist on the other, so it is CREATED there and everything
on it is created on that new page — arriving content lands on its own pages, at
its own coordinates, with nothing already under it. The separation a person needs
comes out of the page rules rather than out of an offset somebody invented, so
nothing is moved and nothing is renamed, and a merge is undone by deleting a page.

The person then merges by hand, on the canvas, where they can see both. After
that, ordinary reconciliation takes over with **no special case at all**: `merge`
is simply the mode in which neither side is authoritative, which is the state
every pass after the first is already in.

### Nothing is rebuilt without being asked, on the side that loses the work

`planAdoption` works out what each mode would DO before anything is written, by
running the reconciler in that mode and counting the operations it produced — so
a plan cannot describe something other than what will happen. Both surfaces then
say the same numbers, in the same words: which side is authoritative, which is
rebuilt, what each holds, what arrives, what goes, and how much arriving content
lands on top of content already there.

A mode whose plan would take content away from the open Crystal document is
answered `file.proposed` and HELD. No pairing, no record, no write, until
somebody in Crystal answers `decideAdoption` — so declining is a deletion from a
Map rather than an undo of something half-made, and the pairing the proposal
would have replaced is left exactly as it was.

**The gate turns on the CONSEQUENCE rather than on the mode**, and it turns on
ELEMENTS rather than pages. "Rebuild this document from the other file" removes
everything when the document holds a design and removes nothing when it is
empty — the common case, the one the feature was built for, and one nobody
should have to confirm. And every new Crystal document holds one empty `Page 1`,
which a rebuild always replaces; gating on pages would put a prompt on the most
ordinary pairing there is, and a prompt that always appears is one nobody reads.

### And the mirror of it, because the panel offers every mode

Crystal's panel offers all three modes rather than only the one that was asked
for — a person told "this removes 214 elements" needs somewhere to go that is not
"cancel". But one of those three rebuilds the CLIENT's file, and a person here
pressing it would destroy a file they cannot see, belonging to somebody who asked
for the opposite direction and was never asked about this one. **Confirmed only
by the side NOT being rebuilt is not confirmed**, which is the same sentence the
gate above exists for, read the other way round.

So `needsClientConsent` is the mirror of `removesFromDocument`, with one
exemption: **the client asking for the mode itself.** A person choosing a rebuild
of their own file is in that tool, looking at it, and their own panel says what it
removes — so the rule is not "a mode that removes from the client is never
applied", it is "a mode that removes from the client is applied only when the
client is the one who asked for it".

Pressing it here therefore ASKS. Crystal refuses, the question stays standing with
the refusal named beside it, and the client is sent
`AdoptionNeedsClientConsent` — which its panel answers by putting its own adoption
question back. If that person agrees, they connect again choosing that mode, and
the ordinary `file.pair` route pairs. **The consent is that frame**, which already
exists and already means "this is how I want the two files to meet", so nothing
was added to the surface a hostile local page can reach. The button's label says
`Ask — …` for exactly the modes this applies to, decided by the same predicate the
session refuses on, because the one press whose effect is nothing must not look
like the one press that destroys a file.

The apparent count asymmetry on the client's own rebuild is deliberate and
load-bearing. Counting removals requires reading that file. Opening or installing
the plugin reads nothing until the person presses Connect, and an exact count is
not grounds to move that consent boundary earlier. Before connection the panel
therefore names the destructive effect and says when exact counts become
available; after connection the measured adoption plan supplies them. The
artifact test pins both the no-read-before-press gate and this explanation.

**A refused answer is named, never silent.** A proposal outlives an answer that
could not be acted on and carries the reason on `refusal`: a mode only the other
side can agree to, a client no longer connected, a document closed since the
question was asked, a mode this session never planned. Two of those used to return
in silence, so a person's press had no effect and no message. The question is
still standing while a refusal is showing, because nothing was written — so every
other answer on that panel still means what it did.

## A page that cannot be made is cut, and named

The page count is not symmetric. Figma's Starter plan caps a file in a team
project at three pages, Drafts are unlimited, and Crystal has no cap at all — so
a fourth page can be perfectly ordinary on one side and impossible on the other.
No capability can predict it: it is a fact about one file's plan rather than
about a host, and it is only knowable by having tried.

Dropping that page's content is the accepted answer. What makes it a CUT rather
than a silence is that the page is named, everything on it is named, the reason
travels with them in the refusing side's own words, and both surfaces say so —
the page first, because it explains every element under it.

An element the two sides come to hold on DIFFERENT pages is cut the same way.
Crystal's scene graphs are per page and `@repo/workspace` has no cross-page move,
so `SYNC_PAGE_RELOCATE_HOSTS` omits it; synthesising the move — delete here,
rebuild there — would mint a new node id for a node nobody deleted and rebuild it
from whatever this side could read, which is a guess dressed as a move. Widening
that one set is the whole edit that turns it on.

## Pages are written in three phases

A page has to exist before a node is created on it, and it must not be removed
until every node leaving it has been moved off — a node moved from a doomed page
to a surviving one exists on both sides and would otherwise end up on neither. So
every applier does: make, rename and reorder pages; then the node operations;
then remove the pages that are going. `splitPageOperations` performs the split so
that no port writes the rule out a second time.

Page structure is the one boundary answer that does not come from the capability
registry, and the reason is stated in `src/capability/`: the registry's unit is a
node operation or a host runtime port, and it has no word for a page at all. What
stands in its place is the same kind of claim `SYNC_BUILDABLE_KINDS` makes — a
fact about which of canvas sync's own ports can do it, checked by a test — so
that "pages do not cross" is a sentence somebody wrote rather than a silence
nobody noticed.

## Order is a NEIGHBOUR, and turning one back into a number has two traps

Nothing on the wire carries a position. An operation names the sibling it should
sit immediately after, because the two files do not hold the same content — a
number counted on one lands somewhere else on the other, and shoves along
everything the boundary cut. Every applier turns that neighbour back into an
index at the last moment, and `seatAfter` is the arithmetic so that no applier
writes it out a second time. Pages and nodes are the same question asked of
different lists; the two drifted while there were two spellings of it.

Two things go wrong when it is written out again, and neither shows on the cases
a test is likely to pick:

- **The moving element must not be counted.** A host that takes it out of its
  position before putting it back is reading an index against the shorter list.
  Counting it is right for `after: null` and for a backward move, and one seat
  too far right for a forward one. That is what `seatAfter`'s `moving` argument
  is for. There is a second convention and it is named at the function rather
  than left to be discovered: Crystal's `SceneGraph.moveNode` resolves its
  fractional index against the list WITH the moving node still in it, so
  excluding the node there would move it one seat too far left.
- **A subtree's anchors name siblings that do not exist yet.** A container and
  its children cross in ONE frame, so each child's anchor names a node the same
  frame is about to create. Every applier but one resolves an anchor at the
  moment it applies the operation, against a document that already holds
  whatever the frame did before it, so this costs them nothing. The figma client
  cannot: `edit` takes a synchronous closure and reading a parent's children is
  asynchronous, so every seat has to be settled before any of the frame happens.
  It therefore SIMULATES the frame — a container's child list is seeded once and
  each seat it hands out is spliced into it — rather than reading the document
  once per operation, which resolved every child's anchor to nothing, seated
  them all first, and delivered a container's children reversed.

Both are covered against the real figma client and the real figma adapter in
`__tests__/figma-client/subtree.test.ts`, which is also where the QUIET is
asserted: a frame that carries a subtree must leave nothing to say afterwards,
in either direction. Convergence alone is not that — an oscillation converges
over and over.

## A pairing outlives the application

The correspondence a pairing builds is expensive to make and impossible to
re-derive: reopening Crystal without it would leave two pages that were built
from each other and no way back except adopting one side again, rebuilding a
page that did not need rebuilding. So the pairing is written into the **Crystal**
document — the file binding, the identity mapping for pages AND nodes, whether it
is paused, when this document last moved, and per node whether each destination
holds its current state.

The PAGE mapping is the half nothing else could rebuild. A node's correspondence
could at least be re-established by adopting one side again; a page's could only
be re-established by matching pages on their names, which is the one rule this
feature does not have. A version-1 record — which named one page on each side —
is refused rather than migrated, because turning it into a file pairing would
mean deciding what the file's other pages correspond to.

**Outside undo scope**, following the precedent the content-addressed image and
font registries set. The reason is concrete: undoing a design change must not
also undo the record that the change had been synchronized, or whether something
is re-sent would be decided by the undo stack instead of by what the two pages
actually hold.

Three things are deliberately absent from the record.

- **The baseline.** A reconnecting client reports its whole file, which is what
  re-establishes it. Storing it would put a second copy of every carried
  property inside the document it describes.
- **Any list of operations.** The record says what still needs attention; it is
  not a replay log. Reconciliation stays state-based, so a long gap converges in
  one pass rather than replaying stale edits onto a document that moved on.
- **The session token.** A workspace document synchronizes to everyone who can
  open it, so a credential written into one travels with it. Reconnecting after
  a restart costs one fresh pairing code; the pairing is what survives.

`isSynchronized` is an object keyed by DESTINATION from the first commit, even
though exactly one destination exists — a second one is then a new key rather
than a migration of everything already written.

The first pass after a restart is the one place the record does more than
report. There is no baseline in memory, and neither side can truthfully say when
its page last changed before anyone was listening, so resolving by clock would
revert somebody's work about half the time. The record answers per node instead:
one recorded as agreed still holds the agreed value, so any difference is the
client's; one recorded as behind holds a change the destination never took, so
what this document holds stands.

## Coming back is a press IN CRYSTAL, and the code is what makes a NEW pair

The pairing code is the **only** gate on the bridge. A WebSocket is not subject
to same-origin policy, so any page the user visits can knock on the port, and a
local process that squats it first can impersonate Crystal. So a rule that skips
the code has to turn on something a caller cannot supply.

**A person pressing a button is exactly that**, and it is the whole design. A
`session.reconnect` binds nothing: Crystal answers `session.returning`, names the
pairing — the file it is bound to, and the document it would be bound back to —
to somebody here, and rebinds only when they press. Every field the client sent
is a claim; the press is not.

Two things follow, and they point the same way.

**It is a tightening, even though it removed conditions.** The gate this replaced
turned on the caller proving WHICH file it was, and every one of its inputs — the
file key, the link, the destination — came from the caller.

**It works on every distribution, which the old rule did not.** Proving which
file a Figma plugin is in needs `figma.fileKey`, and Figma grants that only under
`enablePrivatePluginApi`, which the Community artifact deliberately does not ask
for (the reasoning is under *The way back to the other side's file*). The target
distribution is the Community one, so the shortcut was unconditionally off
everywhere it would actually be installed.

### What Crystal is still willing to ASK about

`offerableReturn` decides whether a question is worth putting, never whether a
caller may bind. Its four conditions keep a pointless or misleading question off
a designer's screen; **none of the three that turn on something the CALLER said
is load-bearing for security**, because a caller can say anything. What is
load-bearing is the press, and — for the second door below — whether the shell
says this connection redeemed a code or presented a stored token.

1. **The caller has said hello.** A pairing carries to a named host profile and
   its boundary was derived from that profile.
2. **A document is open, and a stored pairing exists for THIS document and THAT
   destination.** One exact lookup, because a pairing's id is its document plus
   its destination — so there is exactly one candidate or none. Every pairing the
   session holds got there one of two ways: a person answered the question of how
   the two files should meet, or that answer was read back out of the document.
   There is no third way to make one, so finding one is finding a human decision.
   A first-time pair has no record and gets no offer.
3. **The caller names the file the pairing was made with.**
4. **The two addresses do not CONTRADICT each other.** If the pairing holds a
   readable link and the caller presents one and they name different files, this
   is a different file and the question would be misleading. An absent link on
   either side refuses nothing — silence is not evidence, and it is the ordinary
   state of a Community build.
Nobody else being on that pairing is checked when the question is PUT
(`handleReconnect`) and again when it is answered (`decideReturn`), rather than
inside `offerableReturn` — which is why `session.status` can answer `true` about
a pairing a `session.reconnect` will then refuse. That is a real wart and it is
named rather than hidden: the answer to `session.status` is about whether this
file has a pairing here, and who is on it right now is a fact that can change
between the two frames anyway.

**"More than one pairing is active" is deliberately no longer a refusal.** That
was right for an automatic bind, where a second pairing meant a choice nothing
could make safely. It is wrong for a question: the pairing being offered is named
to the person, and condition 2 makes it exact rather than chosen.

**Every press is re-checked against the things that can MOVE while a question is
on screen** — the pairing still existing, the client still being on the
connection that asked, nobody else having taken the pairing, and the open
document still being the pairing's. What is not re-checked is what cannot change
under a standing question without one of those also changing: the caller's hello,
its file key, and the addresses.

A press that cannot be acted on says why — to the person, beside the question,
AND to the client, which is otherwise sitting on "waiting for somebody in
Crystal" with no exit. The question stays standing, because nothing was bound and
because pressing again once the situation is fixed is a real recovery. A press
against a question nobody is asking any more is the one silent path, and
deliberately: a surface can be a frame behind a connection that dropped, and a
stale press is not an error a person should be shown.

**An UNCONFIRMED pairing carries nothing, in either direction**, the same way a
paused one does. A client whose socket dropped and returned on its stored token
is rebound by the transport before it has said a word, so without that rule
Crystal would go on pushing this document's edits at a client nobody has agreed
to let back in — leaving the consent enforced by the far side choosing to drop
what it is sent, which is the one place this package never puts a rule.

Unconfirmed is two facts, not one, because neither implies the other. A QUESTION
standing holds however the connection got here, including one that redeemed a
code and asked anyway. A connection that got in on a STORED TOKEN holds from the
moment the socket returns — before any frame, which is the window a question
cannot see — and keeps holding through a refusal, because being refused is not
being confirmed. A connection leaves that set at one place, the bind, and both
routes into a bind have already passed a person. So nothing a caller can send
switches the rule off.

**Where the rule is asked is the load-bearing part.** It is asked inside
`syncPairing` — the one function both directions come through — rather than at
the sites that call it. Asked at the callers it was a rule each new caller had to
remember, and twice it was not: the press landed on the outbound path and
`file.state`, while `file.written` (which is `file.state` under another name, and
whose handler was never even handed the connection to ask about), the live
gesture ticker, and a person pressing Resume all carried. Asked at the funnel it
is not something a sixth caller remembers; it is what carrying means. A test
enumerates the callers so a new one cannot arrive unnoticed.

The two inbound handlers ask it a second time, before they record anything, and
that is a different rule rather than the same one twice. What they stop is an
unconfirmed caller writing itself into the pairing's memory of the far side — the
mirror, the correspondences it claims to have created, the writes it claims to
have carried out — none of which is the carry, and all of which outlives a carry
that was refused downstream. A refusal there is answered rather than dropped: a
client told nothing sits reporting into silence believing it is synchronised.

Both are reported. `awaitingPress` on a pairing's status is what stops the panel
saying "connected" about a socket that really is open and across which nothing
can move.

`session.reconnect` is its own frame rather than a flag, and two properties come
from that structurally rather than from a check: it has **no `adopt` field**, so
no reconnect can rebuild one side's file from the other; and the host answers it
only by rebinding a pairing that already exists, so it can never create one.

### The second door, and why it answers to the same rules

`file.pair` reaches an existing pairing too — `handlePair` resumes when the
client names the file the pairing was made with, and for the Figma client that
name is `figma.root.id`, `0:0` in every file ever made, so **every** figma file
matches. A press that locked one door of a room with two would be worth nothing:
a client could skip the question, or take this way in after somebody had pressed
"Not now".

So that branch refuses in exactly the two cases the press exists for.

- **A contradicting address** is refused rather than resumed, and refused rather
  than allowed to fall through to a first pairing — falling through reaches
  `makePairing`, which replaces the pairing and forgets its record, destroying
  the correspondence in the name of protecting it. The person is told which file
  this document is already bound to and can unpair it deliberately.
- **A connection that presented a STORED TOKEN** cannot resume; it is told to ask
  instead. A connection that redeemed a **code** can, and that is not a hole: the
  code was shown by Crystal and read out by a person here, which is the same
  human decision the press is, taken earlier and at more cost. Asking again after
  six typed characters would be asking one question twice.

Which of the two it was is the SHELL's word (`LocalBridgeConnectionV1.resumed`),
not the caller's — the only fact about a caller on this socket that the caller
did not supply.

The client half matters as much, because the panel stops asking how the two
files should meet the moment it has a token to return with — and whether the return is ON is
Crystal's answer rather than the panel's guess. So the frame that reports Connect
says whether the question was actually on SCREEN, and the client may send the
frame that acts on an adoption only when it was. Told no with the question
hidden, it puts the question back and sends nothing.

`session.status` is the one frame an UNPAIRED caller may send, and its answer is
one boolean about the file it named. Not the document's name, not the file's
name, not how many pairings exist — every one of those is a fact a hostile local
page would also learn, and none is needed to decide whether to show a code field.
The press did not widen it: Crystal names the pairing to the PERSON, who is at
the keyboard, and not to whatever answered a loopback socket. Asking never
creates the question either, so a caller cannot put anything on a designer's
screen by polling.

**Where this stops, and why it stops there.** The gate above is the PROTOCOL's.
The bridge's own gate — a live pairing code or a session token on the handshake
— is unchanged, and the shell forgets every token when it stops listening. So a
client whose token is still good returns with one press; a client whose token
died with the listener presents a code again, and then returns to its pairing
without adopting anything. Weakening the transport gate to close that gap is the
one change this feature must not make.

## The way back to the other side's file

Neither half of a pairing's memory of the client is an address: `fileKey` is
whatever the client calls its file internally — `figma.root.id`, which is `0:0`
in every Figma file ever made — and a name is not a location. So a client that
CAN say where its file lives sends a link on `file.pair`, and the record keeps it
beside the pairing. Unpairing therefore takes it, which is the point of storing
it there.

Nothing navigates to a URL a client sent. It arrives on a loopback socket
anything on this machine can answer, and it is then written into a
**collaborative** document — so `parseFileLink` recognises the parts (a known
host matched exactly, a known path root, a key of the right shape) and rebuilds
both URLs itself, dropping the query and the fragment. `storedFileLink` checks it
again on the way out, because "we wrote it" and "we read it" are different claims
about a document that synchronizes to everyone who can open it.

Both URLs, because the pair of them is the answer: the desktop application is
the better experience and the only one that can load a development build, and
the browser is what works on a machine with no Figma installed. Opening a
specific plugin, with parameters, from a URL is not something Figma documents and
the community has asked for it for years — so the link opens the FILE and the
person presses Run, which is one step fewer rather than none.

Figma hands a plugin `figma.fileKey` only under `enablePrivatePluginApi`, which
the development artifact asks for and the Community artifact deliberately does
not. So on the build this will ship as, a pairing has no link — and the absence
is SPOKEN rather than shown as a missing button: `describeMissingFileLink` is the
sentence, worded here because the reason is a fact about the destination, and a
designer who is not told cannot tell "this build cannot say" from "Crystal lost
it".

**Why the Community artifact does not ask, said as precisely as it can be.**
Figma DOCUMENTS the grant: these APIs are available to a plugin running in
development and to one private to an organization. Figma documents NOTHING about
what happens when a public Community submission asks for them. This package used
to state a rejection there as though it were a rule; the only sources for that
are community forum posts. It is a belief, and it is recorded as one rather than
as a contract.

Nothing rests on which way it turns out, which is why saying so costs nothing.
Community is the distribution this ships as, so the build has to be correct when
the answer is no — and it is: both answers being no is a supported state rather
than a broken one, and coming back to a pairing stopped depending on the key.
Given that, asking for an API with no documented claim to it would put a
reviewer's discretion in the path of a capability the release build never uses.

Coming BACK does not depend on it. That used to be the same question — the return
gate turned on this address, which made the whole feature off on the only
distribution that matters — and it is now a press in Crystal. The link is
corroboration: one that contradicts the pairing's refuses the return, and an
absent one refuses nothing.

## Pausing stops; resuming reconciles

A paused pairing applies nothing to the document and sends nothing to the client
— it is a real stop, because the point of it is to experiment in one tool
without polluting the other. It keeps LISTENING, because a mirror of the far
side is state rather than a queue.

Resuming is therefore not a flush. There is no queue to drain: what happened on
either side is in that side's current state, and one reconcile settles the two
however long the gap was. Three edits during a pause produce one operation after
it, carrying where the node ended up rather than how it got there.

**Resuming answers the PAUSE, and only the pause.** It is a press, but not the
press: "may this pairing start moving again" and "is the client on the other end
of this socket the one you paired with" are two questions, and a resume that
answered the second would let a person let a stranger in by pressing a button
about something else. So a resumed pairing whose socket is still unconfirmed
reconciles nothing — the same reconcile the pause was holding is held by the
press instead — and the panel says which of the two is doing the holding, because
a press that changed nothing and explained nothing is the silence this feature
refuses.

Unpairing forgets the correspondence, the record and the document being watched. The
client discovers it on its next frame, which is refused as unpaired — there is
deliberately no frame that says "we are done", because a message the client might
never receive is a worse contract than one it discovers by asking.

## The protocol is not a sync protocol

It speaks in **document** terms — documents, pages, nodes, and a bounded set of
operations — so that a second local client (an editor integration, a CLI, an MCP
server) can arrive without a redesign. Three rules hold it together:

1. **Closed vocabulary.** A client names things; it can never hand over an
   instruction to execute. Same instinct as `AgentProcessHost`, which names an
   agent id rather than accepting a command line.
2. **Versioned from message one**, so a later client negotiates rather than guesses.
3. **Nothing names one client.** If a field would carry a product's name, it
   belongs in that client instead.

`parseClientFrame` is the only supported way to turn bytes into a message. A
loopback socket is reachable by any page the user is visiting, so every frame is
treated like a hostile artifact: bounded length, checked shape, and refusal
returned as data rather than thrown.

The socket is symmetric, so a client validates too. `parseHostFrame` checks shape
and kind for everything and the whole body of `page.write` — the one host frame a
client acts on by writing into the user's document.

A write report says which write it answers (`FileWrittenBody.writeId`), because
the host suppresses a creation it has already asked for and the fact that
discharges the wait is the answer to the frame that asked. The envelope's own
`id` could not carry it: a client mints that itself and the host echoes it back
on `file.applied`. The field is OPTIONAL, so a client built before it parses
cleanly — its silence is read as the oldest outstanding write, which is what one
ordered socket gives you, and the reading is stated at the function that makes it
rather than assumed at the call sites.

## A gesture is carried while it happens, not once it is over

A drag lasts a second or more. A channel that only spoke when the pointer came
up would make the other tool JUMP, and every frame carries the phase that turns
that into a follow:

- **`live`** is a tick inside a gesture that is still happening. It is a
  PREVIEW: applied so it can be seen, and deliberately not committed to the
  receiving document's history.
- **`settle`** is the hand stopping, so the frame is the state that stands. It
  is applied AND committed, as exactly one entry, however many ticks came
  before it.

Undo is what makes the split worth having in both directions, and neither host
charges for the preview. Figma's own words — *"By default, plugin actions are
not committed to undo history"* — mean a stream into a Figma file costs
nothing and one `figma.commitUndo()` at the end is one entry for one movement.
Crystal's `ephemeralLive` is the same idea from the other side: a write the
UndoManager does not track.

### The two directions know it with different confidence

**Crystal knows its own gesture boundaries exactly**, because the gesture and
the commit both belong to it. But it knows them OUTSIDE the document: a drag in
Crystal previews in presence and writes once on release, so a port that watched
only the document would have nothing to say for the length of the drag. The
workspace port is therefore handed the renderer's authored-edit projection —
the one channel that speaks while a hand is moving — and reads the element
where it is being DRAWN.

**A client watching a foreign document cannot.** No design tool this feature
speaks to announces that a pointer came up, so the end has to be inferred from
a quiet window. That is a heuristic, it is named as one where it is measured
(`FOREIGN_GESTURE_QUIET_MS` in `src/observe/gestureWindow.ts`), and both ways
of being wrong are written down beside it: too short cuts one movement into two
undo entries, too long leaves the change a preview for longer. Neither loses or
misplaces anything.

The rate is not a heuristic. `LIVE_TICK_INTERVAL_MS` bounds how often a moving
hand is reported, and the shape matters: a **debounce** — the reflex for
coalescing a flood of events — restarts on every one of them and therefore
never fires at all while something is continuously moving, which is exactly
what a gesture is. The ticker is armed by the first announcement of a burst and
re-armed only by the first one after it has fired.

### What a preview is NOT

Four rules follow from a preview not being an agreement, and each is somewhere
a gesture used to break something:

- **The reconciler never sees an inbound one.** The workspace port reports a
  node it is previewing on the client's behalf as it was BEFORE the preview.
  Reporting the preview instead told the reconciler that Crystal had made the
  change it was being shown, so it found the two sides agreed, had nothing to
  apply, and putting the preview back left the element where the gesture
  started.
- **The baseline does not move while the CLIENT is mid-gesture**, and does move
  for what we have previewed OUT. The asymmetry is the point: what the far side
  was told and applied really is shared, and banking it is what stops it coming
  back as news — which is how a cancelled drag in Crystal used to be adopted
  FROM Figma. What the client is previewing in is a picture of a pointer that
  has already moved on.
- **Nothing is written into the record.** The record says what the two sides
  have settled, and a preview has settled nothing — so a drag does not put the
  whole record into a document that keeps its history, twice a second, for as
  long as somebody is dragging.
- **A preview this document counts as the CLIENT's hand, not its own.** A live
  report is stamped when the far side changed and our preview of it lands
  milliseconds afterwards, so a document counting its own preview as a move
  would win every tie against the gesture it was previewing.

### A gesture nobody will finish is put back

A connection that drops, a pairing paused, a pairing ended: the far side's hand
may still be moving and this side will never hear where it stopped. So the
preview is rolled back rather than left in the document, where it would be a
change with no author, no undo entry, and nothing on its way to supersede it —
and the client's last report is forgotten too, because the last thing it said
was that preview. The Figma client does the mirror image: a disconnection
commits whatever arrived, since the change is in the file either way and the
only question is whether the person can take it back.

### What a live tick may write, and why so little

Only the geometry, and only on an `update`. That is a drag and a resize, which
is what a gesture is — and the restriction is what makes a preview REVERSIBLE,
which is what makes the settle's single undo entry span the whole movement
rather than its last half-second. A transform can be put back because the value
that was there is a value; a created node cannot be un-created faithfully and a
deleted one cannot be brought back at all, and neither is something a pointer
does while it is still down. Holding them costs nothing: outstanding work is
derived from state on every pass, so the settle applies the rest in full.

The one visible consequence is a preview artifact rather than a loss. An
element dragged INTO a frame follows in its current parent's coordinates until
the settle reparents it a quarter of a second later.

## The canvas has to go quiet

Both directions together can feed each other: Crystal writes, the host announces
the change, the client reports the announcement as news, Crystal writes again.
The host cannot help — it reports whether the author was this user or another
user, and a plugin acting for this user is indistinguishable from this user.

Two filters stop it, and neither writes anything into the user's file:

- **The client's mirror** (`src/observe/`) holds the page as it last knew it,
  updated when it reports a value AND when Crystal writes one. A change event
  names the node and the properties that moved but never the value they moved
  from, which is enough: read the node now and compare. Equal is our own echo.
- **The session's baseline** (`src/reconcile/`) is what the two sides have
  agreed on. It moves only when there is nothing left to tell the client —
  advancing it the moment a write is sent would record an agreement one side has
  not heard of, and the client's next report would read as a move back and win.

Comparison is tolerant **per property type**, never by one epsilon. Geometry is
normalized through a transform matrix, so a written `100` reads back as
`99.99999` and exact comparison loops forever; a name has no tolerance at all,
because it is not measured, and a paint set has none either, because no single
number is a tolerance for a colour channel, a gradient stop and a pixel weight
at once. `src/properties/` is that table, exhaustive in both directions so a new
property must name its type and a new type must state how close is close enough.

The whole file is read **once per connection**. After that a change event is
answered with the narrowest read that can answer it — nothing at all for a
property sync does not carry, the named nodes for one it does, the named node
for a creation, and no read at all for a removal. A change to the PAGES is
answered by re-reading the page list alone, because a page carries a name and a
position and nothing else. File size therefore scales with pairing rather than
with typing speed.

Storing a marker on the node was considered and rejected: plugin data writes
raise change events of their own, so the guard would feed the loop it exists to
stop.

### A creation already asked for belongs to the FRAME that asked

The two filters above are about a VALUE coming back. There is a third loop they
cannot see, and it is about a value that has not come back yet.

The baseline moves only when there is nothing left to tell the client, which is
right — so every pass until the answer arrives derives the same creations again.
A pass runs whenever the Crystal document changes, and applying the client's own
content to this document is itself a change. Nothing in the baseline can tell an
unacknowledged creation from an unsent one, so without a separate record the
second pass asks for it a second time and the far side builds two.

`src/session/outstandingWrites.ts` is that record, and its unit is the **frame**.
A `file.write` carries the refs it asked to be created; the `file.written` that
NAMES that frame discharges them. Two facts follow from the unit being a frame
rather than a pairing, and each closes a defect that shipped:

- **A document change does not touch it.** "What the client refused" and "what
  the client has not yet answered" are different facts: the first goes quiet when
  a fresh hand gives a fresh reason to try, the second when the answer arrives.
  They used to be forgotten together, by a function the document observer calls
  on every scene change — so the suppression held only by the accident that a
  merge's own write is scheduled after the set is populated, and one concurrent
  edit during a first pairing sent the whole outbound half again.
- **An answer discharges its own frame and every frame sent before it.** The
  socket is ordered and the client answers each write with one report, so a frame
  still outstanding when a later one is answered was declined or never arrived —
  the client reports nothing at all for a frame naming a file it is not paired
  with. Without this rule a page create lost in transit stayed suppressed for the
  life of the pairing, which is exactly how the page half failed while the node
  half was failing in the opposite direction.

**An operation whose NEIGHBOUR is a create still in flight waits for it too.** An
anchor that does not resolve means "first" — right when the neighbour was cut,
because there is genuinely nothing on that side to sit after, and wrong when it
is merely unanswered: the element lands at the front and stays there, with each
side recording its own order as agreed. That was previously invisible because the
same pass re-derived the neighbour's create into the same frame, where its ref
resolved. The order was not being kept; it was being bought with a duplicate.

### Two bounds, because a guard that fails by exhausting memory says nothing

`MAX_OUTSTANDING_WRITES` bounds the memory and the wait: a client that has not
answered that many consecutive writes is gone rather than busy, and the oldest
frame is presumed lost — the same reaping a later answer would have done, taken
early. The consequence is a retry, so it is not reported as a refusal.

`MAX_CREATE_ATTEMPTS` bounds the RUNAWAY, and this one is loud. Suppressing a
create in flight does nothing about a create that is answered and still does not
appear: the next pass derives it again, and the one after that. Measured, that
loop does not produce a duplicate node and a red test — it produces
`JavaScript heap out of memory`, and on a real file it is a page filling with
copies of one element. So attempts are counted, consecutively, reset the moment
the far side reports having made the element; reaching the bound is a **cut**,
named on both surfaces with the reason `CreateAbandoned`, and a PAGE that reaches
it goes to the reconciler's `unavailablePages` door so everything on it is named
too rather than being dropped for want of a page key that is never coming.

The number answers an OPERATIONAL question — has this loop run more times than
any correct settlement could need? — and is deliberately not a second opinion
about whether the element could cross, which the capability registry owns, nor
about whether two readings are the same reading, which the tolerance table owns.

## Where the rest of it lives

- **The socket and the gate** — `apps/native/src-tauri/plugins/tauri-plugin-crystal-local-bridge`.
  It binds BOTH loopback addresses — `127.0.0.1` and `::1` — on one port, refuses
  any connection without a live pairing code or session token, and then relays
  frames without reading them. Both, and not either: a client is granted the
  bridge by NAME, and `localhost` resolves to `::1` before `127.0.0.1` on macOS,
  so a bridge on one family alone would be reachable or not by luck. A failed
  IPv6 bind therefore fails the whole start rather than leaving half a bridge.
- **The shell capability** — `localBridge` on `ClientHost` (`@repo/product/platform`),
  present only where the shell can bind a socket and keep it. The browser build
  omits it by construction and the native build omits it on iOS, where the OS
  reclaims a background socket. It is an OPTIONAL property rather than an
  implementation that throws, so a build that cannot listen cannot compile a
  call to the sync entry point.
- **Where a pairing is kept** — the `canvasSync` root of the workspace document,
  deliberately outside the `UndoManager` scope (`@repo/workspace`).
- **The workspace adapter** — `packages/client/product/src/features/canvas-sync`,
  the one place this package's plain objects meet a real document.

## Building the Figma client

```bash
pnpm --filter @repo/canvas-sync build:client
```

Writes `generated/development/` and `generated/public-community/` (git-ignored).
Load `generated/development/figma/manifest.json` from Figma Desktop. The plugin
id is a placeholder until Figma assigns one — the projection reports the artifact
as `unverified` rather than pretending otherwise.

The artifact grants `ws://localhost:48151` through **Figma's** `allowedDomains`,
never through `manifest.network.allowedOrigins`. Two gates, two runtimes:
widening the second to satisfy the first would loosen Crystal's own plugin
sandbox for every plugin it runs.

The NAME rather than `127.0.0.1`, and that is not a style choice: Figma refuses
an IP literal in `allowedDomains` — an artifact granting `ws://127.0.0.1:48151`
fails to import with *"Invalid value for allowedDomains … must be a valid URL"*,
observed against Figma Desktop. A client may only connect to what the manifest
granted, so the name is what the client dials too, and it is why the bridge has
to answer on both loopback addresses. The port is fixed rather than advertised,
because the only thing a person carries between the two applications is the
pairing code. `src/protocol/transport.ts` is where both facts are recorded.

## Testing

`__tests__/` mirrors `src/`. The reconciler's and the mirror's suites are the ones
that matter — echo suppression, tolerance, last-write-wins, the fidelity rule, a
stale baseline, a disconnected period and a genuine edit arriving while a write
is in flight are all tables over literals.

End-to-end coverage against a real `WorkspaceDoc` lives with the adapter, in the
product package, including a soak test that drives edits from both sides and
ends by asserting **quiet** — zero operations and zero frames after the last
input, rather than a state that happens to agree. Convergence is not quiet: an
oscillation converges over and over.

`canvasSyncGestures.test.ts` is that soak run at a gesture's rate: both hands
moving at once, ten ticks a second, ending on zero frames, zero undo entries
and a document revision that did not move. It is the load that turns a small
echo leak into an oscillation, and it found three defects nothing else could
see — a preview read back as the document's own state, a re-derivation loop
that exact comparison could not stop because the document normalizes geometry,
and a gesture nobody would finish being applied anyway.

End-to-end coverage against the real **Figma adapter** lives in
`__tests__/figma-client/`, and it is a different question from either of those.
Every other suite here stops at a fake client: it can prove Crystal ASKED for
something, never that anything arrived. `_pairedFigma.ts` wires the real client
through its real `figma.ui` message protocol, the real SDK adapter through
`createUniversal`, the real session, encoder and bounded parser in both
directions, and the same fake host the adapter's own tests use
(`@crystal/universal-plugin/testing/figma`) — then watches a figma document. Reach
for it whenever a change could alter what the far side actually receives; do not
build a second harness beside it, and do not build a second fake figma.

What it caught, stated precisely because the precise version is the useful one:
a frame carrying ONE value the far side cannot write — a radial gradient, which
figma reads into the neutral model and cannot write back — used to refuse every
operation in that frame, and Crystal re-derives an outstanding operation on every
pass, so the poisoned frame came round again for as long as the pairing lived.
A clean frame always crossed. What was dead was every page holding such a value,
which on a real design is most of them. 342 green tests said nothing either way,
because by construction none of them could see the far side at all.

`pages.test.ts` is the same harness asking the question elements cannot: a
pairing that carried every element on the first page and quietly ignored the
second would pass every other suite in that directory.
