'use strict';

const SVG = 'http://www.w3.org/2000/svg';
const CENTRE = 230;
const SEAT_RADIUS = 183;
const SHORT_LABELS = 'ABCDEFGHIJKL';
const MIN_GUESTS = 3;
const MIN_PUZZLE_GUESTS = 7;
const MAX_GUESTS = 12;
const PROMPT = 'Select two guests to swap seats.';
const GOAL = 'Seat everyone beside two people they get on with.';
const select = id => document.getElementById(id);
const ui = {
  premise: select('premise'),
  card: document.querySelector('.board-card'),
  seats: select('seats'),
  plates: select('place-settings'),
  links: select('neighbour-links'),
  clashes: select('clash-count'),
  status: select('table-status'),
  score: select('score'),
  guarantee: select('guarantee'),
  reveal: select('reveal'),
  undo: select('undo'),
  redo: select('redo'),
  reset: select('reset'),
  random: select('new-puzzle'),
  puzzleCount: select('puzzle-count'),
  custom: select('custom-puzzle'),
  editor: select('editor'),
  count: select('guest-count'),
  editGuest: select('edit-guest'),
  name: select('guest-name'),
  friends: select('friend-options'),
};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const numberFormat = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });

let puzzle;
let customPuzzle;
let pressPuzzleShown = false;
let selectedGuest = null;
let editedGuest = 0;
let revealSequence = 0;
let revealing = false;
let seatButtons = [];

function guestIds(count) {
  return Array.from({ length: count }, (_, guest) => guest);
}

function shuffled(values) {
  const result = [...values];
  for (let last = result.length - 1; last > 0; last--) {
    const next = Math.floor(Math.random() * (last + 1));
    [result[last], result[next]] = [result[next], result[last]];
  }
  return result;
}

function getOn(graph, first, second) {
  return Boolean(graph[first] & (1 << second));
}

function setFriendship(graph, first, second, isFriend) {
  if (isFriend) {
    graph[first] |= 1 << second;
    graph[second] |= 1 << first;
  } else {
    graph[first] &= ~(1 << second);
    graph[second] &= ~(1 << first);
  }
}

function pairs(count) {
  const result = [];
  for (let first = 0; first < count; first++) {
    for (let second = first + 1; second < count; second++) {
      result.push([first, second]);
    }
  }
  return result;
}

function startWithClash(graph, pairList) {
  const order = shuffled(guestIds(graph.length));
  if (countClashes(graph, order) > 0) return order;

  const clash = pairList.find(([first, second]) => !getOn(graph, first, second));
  if (!clash) return order;
  const [first, second] = clash;
  return [first, second, ...order.filter(guest => guest !== first && guest !== second)];
}

function createPuzzle(mode, graph, initialOrder) {
  return {
    mode,
    graph,
    initialOrder,
    order: [...initialOrder],
    history: [],
    redo: [],
    names: guestIds(graph.length).map(guest => SHORT_LABELS[guest]),
  };
}

function openingPuzzle() {
  const count = 8;
  const graph = Array(count).fill(0);
  for (const [first, second] of pairs(count)) {
    const gap = second - first;
    const distance = Math.min(gap, count - gap);
    setFriendship(graph, first, second, distance !== 3);
  }
  return createPuzzle('main', graph, [0, 1, 4, 3, 2, 5, 6, 7]);
}

function twelveGuestPuzzle() {
  const graph = Array(MAX_GUESTS).fill(0);
  for (const [first, second] of pairs(MAX_GUESTS)) {
    setFriendship(graph, first, second, first % 2 !== second % 2);
  }
  return createPuzzle('twelve', graph, [0, 1, 2, 4, 3, 5, 6, 7, 9, 8, 10, 11]);
}

function randomPuzzle(count) {
  const ids = guestIds(count);
  const graph = ids.map(guest => ((1 << count) - 1) ^ (1 << guest));
  const degrees = ids.map(() => count - 1);
  const minimum = Math.ceil(count / 2);
  const pairList = shuffled(pairs(count));
  for (const [first, second] of pairList) {
    if (degrees[first] <= minimum || degrees[second] <= minimum) continue;
    setFriendship(graph, first, second, false);
    degrees[first]--;
    degrees[second]--;
  }
  return createPuzzle('random', graph, startWithClash(graph, pairList));
}

function makeCustomPuzzle(count) {
  const ids = guestIds(count);
  const graph = ids.map(() => 0);
  ids.forEach(guest => setFriendship(graph, guest, (guest + 1) % count, true));
  return createPuzzle('custom', graph, startWithClash(graph, pairs(count)));
}

function countClashes(graph, order) {
  return order.reduce((count, guest, seat) =>
    count + Number(!getOn(graph, guest, order[(seat + 1) % order.length])), 0);
}

function minimumFriends(graph) {
  return Math.min(...graph.map(friendships => {
    let count = 0;
    while (friendships) {
      friendships &= friendships - 1;
      count++;
    }
    return count;
  }));
}

function findCycle(graph, order) {
  const count = graph.length;
  const first = order[0];
  const all = (1 << count) - 1;
  const deadEnd = new Uint8Array((all + 1) * count);
  // Try each guest's current clockwise neighbour first to preserve familiar parts of the table.
  const choices = Array.from({ length: count }, () => []);
  order.forEach((guest, seat) => {
    const clockwise = [...order.slice(seat + 1), ...order.slice(0, seat)];
    choices[guest] = clockwise.filter(other => getOn(graph, guest, other));
  });
  const path = [first];

  function extend(visited, last) {
    if (visited === all) return getOn(graph, last, first);
    const state = visited * count + last;
    if (deadEnd[state]) return false;
    for (const next of choices[last]) {
      const bit = 1 << next;
      if (visited & bit) continue;
      path.push(next);
      if (extend(visited | bit, next)) return true;
      path.pop();
    }
    deadEnd[state] = 1;
    return false;
  }

  return extend(1 << first, first) ? path : null;
}

function svg(tag, attributes) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function makeSeats(count) {
  seatButtons = guestIds(count).map(seat => {
    const button = document.createElement('button');
    button.className = 'seat';
    button.type = 'button';
    const initials = document.createElement('span');
    initials.className = 'initials';
    initials.setAttribute('aria-hidden', 'true');
    button.append(initials);
    button.addEventListener('click', () => pickSeat(seat));
    return button;
  });
  ui.seats.replaceChildren(...seatButtons);
}

function polar(seat, count, radius = SEAT_RADIUS) {
  const angle = -Math.PI / 2 + seat * 2 * Math.PI / count;
  return { x: CENTRE + radius * Math.cos(angle), y: CENTRE + radius * Math.sin(angle) };
}

function guestName(guest) {
  return puzzle.names[guest] || SHORT_LABELS[guest];
}

function drawPlaces() {
  const count = puzzle.order.length;
  const circles = guestIds(count).map(seat => {
    const position = polar(seat, count, 144);
    return svg('circle', { cx: position.x, cy: position.y, r: 8.5, class: 'plate' });
  });
  const rims = circles.map(circle => svg('circle', {
    cx: circle.getAttribute('cx'), cy: circle.getAttribute('cy'), r: 6, class: 'plate-rim',
  }));
  ui.plates.replaceChildren(...circles, ...rims);
}

function drawLinks() {
  const { graph, order } = puzzle;
  const elements = [];
  order.forEach((guest, seat) => {
    const next = (seat + 1) % order.length;
    const start = polar(seat, order.length);
    const end = polar(next, order.length);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const inset = 19 / Math.hypot(dx, dy);
    const clash = !getOn(graph, guest, order[next]);
    elements.push(svg('line', {
      x1: start.x + dx * inset, y1: start.y + dy * inset,
      x2: end.x - dx * inset, y2: end.y - dy * inset,
      class: clash ? 'clash-link' : 'friend-link',
    }));
    if (clash) {
      const x = (start.x + end.x) / 2;
      const y = (start.y + end.y) / 2;
      const mark = svg('g', { transform: `translate(${x} ${y})` });
      mark.append(svg('circle', { r: 10, class: 'cross-disc' }),
        svg('path', { d: 'M-3.1-3.1l6.2 6.2m0-6.2l-6.2 6.2', class: 'cross-mark' }));
      elements.push(mark);
    }
  });
  ui.links.replaceChildren(...elements);
}

function clashLabel(number) {
  return `${number} clashing ${number === 1 ? 'pair' : 'pairs'}`;
}

function renderBoard() {
  const { graph, order } = puzzle;
  drawLinks();
  const names = [];
  for (const [seat, guest] of order.entries()) {
    const position = polar(seat, order.length);
    const button = seatButtons[seat];
    const friend = selectedGuest !== null && getOn(graph, selectedGuest, guest);
    const neighbours = [
      order[(seat + order.length - 1) % order.length], order[(seat + 1) % order.length],
    ];
    const clashes = neighbours.filter(other => !getOn(graph, guest, other)).map(guestName);
    button.style.left = `${100 * position.x / (2 * CENTRE)}%`;
    button.style.top = `${100 * position.y / (2 * CENTRE)}%`;
    button.firstElementChild.textContent = SHORT_LABELS[guest];
    button.classList.toggle('friend', friend);
    button.setAttribute('aria-pressed', String(selectedGuest === guest));
    button.disabled = revealing;
    const name = guestName(guest);
    if (name !== SHORT_LABELS[guest]) {
      const label = polar(seat, order.length, 124);
      const text = svg('text', { x: label.x, y: label.y, class: 'place-name' });
      const letters = Array.from(name);
      text.textContent = letters.length > 8 ? `${letters.slice(0, 7).join('')}…` : name;
      names.push(text);
    }
    const details = [name === SHORT_LABELS[guest] ? `Guest ${name}` : `${name}, guest ${SHORT_LABELS[guest]}`];
    if (friend) details.push(`gets on with ${guestName(selectedGuest)}`);
    if (clashes.length) details.push(`clashes with ${clashes.join(' and ')}`);
    button.setAttribute('aria-label', details.join(', '));
    button.title = details.join(', ');
  }
  select('place-names').replaceChildren(...names);
  const clashes = countClashes(graph, order);
  ui.clashes.textContent = clashes ? clashLabel(clashes) : 'No clashes';
  ui.clashes.classList.toggle('solved', clashes === 0);
  ui.undo.setAttribute('aria-disabled', String(puzzle.history.length === 0));
  ui.redo.setAttribute('aria-disabled', String(puzzle.redo.length === 0 || revealing));
}

function renderGuarantee() {
  const count = puzzle.graph.length;
  const fewest = minimumFriends(puzzle.graph);
  ui.score.value = numberFormat.format(2 * fewest / count);
  ui.score.title = `2 × ${fewest} ÷ ${count}`;
  ui.guarantee.textContent = 2 * fewest >= count
    ? 'A seating plan is guaranteed.'
    : 'A seating plan may still be possible.';
}

function announce(message, details) {
  ui.status.replaceChildren(message);
  if (details) {
    const description = document.createElement('span');
    description.className = 'sr-only';
    description.textContent = ` ${details}`;
    ui.status.append(description);
  }
}

function celebrate(message) {
  announce(message);
  ui.card.classList.remove('celebrate');
  requestAnimationFrame(() => ui.card.classList.add('celebrate'));
}

function recordSeatingChange(action, before, after) {
  puzzle.history.push({ action, before, after: [...after] });
  puzzle.redo.length = 0;
}

function pickSeat(seat) {
  if (revealing) return;
  const guest = puzzle.order[seat];
  if (selectedGuest === guest) {
    selectedGuest = null;
    renderBoard();
    announce(PROMPT);
    return;
  }

  if (selectedGuest === null) {
    selectedGuest = guest;
    const friends = guestIds(puzzle.graph.length)
      .filter(other => getOn(puzzle.graph, guest, other)).map(guestName);
    renderBoard();
    const name = guestName(guest);
    const clue = friends.length
      ? `The outlined guests get on with ${name}.`
      : `${name} gets on with nobody at this table.`;
    announce(`Select any other guest to swap seats. ${clue}`, friends.length
      ? `${name} gets on with ${friends.join(', ')}.` : undefined);
    return;
  }

  const first = puzzle.order.indexOf(selectedGuest);
  const firstName = guestName(selectedGuest);
  const before = [...puzzle.order];
  selectedGuest = null;
  [puzzle.order[first], puzzle.order[seat]] = [guest, puzzle.order[first]];
  recordSeatingChange('Swap', before, puzzle.order);
  renderBoard();
  const clashes = countClashes(puzzle.graph, puzzle.order);
  if (!clashes) {
    celebrate('Solved! Nobody clashes. Try a new puzzle.');
  } else {
    announce(`Swapped ${firstName} and ${guestName(guest)}. ${clashLabel(clashes)} left.`);
  }
}

function setRevealing(value) {
  revealing = value;
  ui.reveal.disabled = value;
  ui.editor.querySelector('fieldset').disabled = value;
  ui.count.disabled = value;
  ui.editGuest.disabled = value;
  ui.name.disabled = value;
}

function stopReveal() {
  revealSequence++;
  for (const button of seatButtons) {
    for (const animation of button.getAnimations()) animation.cancel();
  }
  setRevealing(false);
}

function swapAnimation(first, second) {
  const oldFirst = seatButtons[first].getBoundingClientRect();
  const oldSecond = seatButtons[second].getBoundingClientRect();
  const dx = oldSecond.x - oldFirst.x;
  const dy = oldSecond.y - oldFirst.y;
  const animations = [[first, dx, dy], [second, -dx, -dy]].map(([seat, x, y]) =>
    seatButtons[seat].animate(
      [{ translate: `${x}px ${y}px`, opacity: .75 }, { translate: '0px 0px', opacity: 1 }],
      { duration: 300, easing: 'cubic-bezier(.22,.61,.36,1)' },
    ));
  return Promise.allSettled(animations.map(animation => animation.finished));
}

async function revealPlan() {
  if (revealing) return;
  const target = findCycle(puzzle.graph, puzzle.order);
  selectedGuest = null;
  if (!target) {
    renderBoard();
    announce('There’s no way to seat everyone without a clash.');
    return;
  }
  if (countClashes(puzzle.graph, puzzle.order) === 0) {
    renderBoard();
    celebrate('This seating plan already works. Nobody is next to someone they clash with.');
    return;
  }
  recordSeatingChange('Solution reveal', [...puzzle.order], target);
  if (reducedMotion.matches) {
    puzzle.order = target;
    renderBoard();
    celebrate('Seating plan found. Everyone gets on with both neighbours.');
    return;
  }

  const sequence = ++revealSequence;
  setRevealing(true);
  announce('Seating plan found. Swapping guests into place…');
  for (const [seat, guest] of target.entries()) {
    if (sequence !== revealSequence) return;
    const other = puzzle.order.indexOf(guest);
    if (seat === other) continue;
    [puzzle.order[seat], puzzle.order[other]] = [guest, puzzle.order[seat]];
    renderBoard();
    // The buttons stay at fixed seat positions; animate the new occupants from their old seats.
    await swapAnimation(seat, other);
  }
  if (sequence !== revealSequence) return;
  setRevealing(false);
  renderBoard();
  celebrate('Seating plan found. Everyone gets on with both neighbours.');
  // Restore focus if disabling the button dropped it, but respect an intentional move away.
  if (document.activeElement === document.body) ui.reveal.focus({ preventScroll: true });
}

function option(value, label) {
  return new Option(label, value);
}

function editorOptionLabel(guest) {
  const name = guestName(guest);
  return name === SHORT_LABELS[guest] ? `Guest ${name}` : `${SHORT_LABELS[guest]} · ${name}`;
}

function renderEditor() {
  ui.count.value = puzzle.graph.length;
  const guests = guestIds(puzzle.graph.length);
  ui.editGuest.replaceChildren(...guests.map(guest => option(guest, editorOptionLabel(guest))));
  ui.editGuest.value = editedGuest;
  ui.name.value = guestName(editedGuest);

  const choices = guests.filter(guest => guest !== editedGuest).map(guest => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = getOn(puzzle.graph, editedGuest, guest);
    input.addEventListener('change', () => {
      setFriendship(puzzle.graph, editedGuest, guest, input.checked);
      selectedGuest = null;
      renderBoard();
      renderGuarantee();
      const relationship = input.checked ? 'get on' : 'clash';
      announce(`${guestName(editedGuest)} and ${guestName(guest)} now ${relationship}. ${clashLabel(countClashes(puzzle.graph, puzzle.order))}.`);
    });
    label.append(input, document.createTextNode(guestName(guest)));
    return label;
  });
  ui.friends.replaceChildren(...choices);
}

function loadPuzzle(next) {
  if (revealing) puzzle.order = [...puzzle.history.at(-1).after];
  stopReveal();
  puzzle = next;
  selectedGuest = null;
  const isCustom = puzzle.mode === 'custom';
  ui.editor.hidden = !isCustom;
  ui.custom.setAttribute('aria-expanded', String(isCustom));
  ui.custom.textContent = isCustom ? 'Go to table editor' : 'Make your own table';
  if (puzzle.mode === 'main') {
    ui.premise.textContent = `Each guest gets on with five others. ${GOAL}`;
  } else if (puzzle.mode === 'twelve') {
    ui.premise.textContent = `Each of the 12 guests clashes with five others. ${GOAL}`;
  } else {
    ui.premise.textContent = GOAL;
  }
  makeSeats(puzzle.order.length);
  drawPlaces();
  renderBoard();
  renderGuarantee();
  if (isCustom) renderEditor();
  announce(PROMPT);
}

function stepSeatingHistory(isRedo) {
  if (isRedo && revealing) return;
  const from = isRedo ? puzzle.redo : puzzle.history;
  const to = isRedo ? puzzle.history : puzzle.redo;
  const entry = from.pop();
  if (!entry) return;
  stopReveal();
  selectedGuest = null;
  to.push(entry);
  puzzle.order = [...(isRedo ? entry.after : entry.before)];
  renderBoard();
  const clashes = countClashes(puzzle.graph, puzzle.order);
  announce(`${entry.action} ${isRedo ? 'redone' : 'undone'}. ${clashes ? clashLabel(clashes) : 'No clashes'}.`);
}

ui.reveal.addEventListener('click', revealPlan);
ui.undo.addEventListener('click', () => stepSeatingHistory(false));
ui.redo.addEventListener('click', () => stepSeatingHistory(true));
ui.reset.addEventListener('click', () => {
  stopReveal();
  puzzle.order = [...puzzle.initialOrder];
  puzzle.history.length = 0;
  puzzle.redo.length = 0;
  selectedGuest = null;
  renderBoard();
  announce(`Seats reset. ${clashLabel(countClashes(puzzle.graph, puzzle.order))}.`);
});
ui.puzzleCount.replaceChildren(...Array.from({ length: MAX_GUESTS - MIN_PUZZLE_GUESTS + 1 }, (_, index) => {
  const count = index + MIN_PUZZLE_GUESTS;
  return option(count, count);
}));
ui.puzzleCount.value = '8';
ui.random.addEventListener('click', event => {
  const count = Number(ui.puzzleCount.value);
  const showPressPuzzle = count === MAX_GUESTS && !pressPuzzleShown;
  if (showPressPuzzle) pressPuzzleShown = true;
  loadPuzzle(showPressPuzzle ? twelveGuestPuzzle() : randomPuzzle(count));
  announce(`New puzzle with ${count} guests. ${PROMPT}`);
  if (event.detail === 0) seatButtons[0].focus();
});
ui.custom.addEventListener('click', () => {
  customPuzzle ??= makeCustomPuzzle(8);
  if (puzzle.mode !== 'custom') loadPuzzle(customPuzzle);
  ui.count.focus();
});
ui.count.replaceChildren(...Array.from({ length: MAX_GUESTS - MIN_GUESTS + 1 }, (_, index) => {
  const count = index + MIN_GUESTS;
  return option(count, count);
}));
ui.count.addEventListener('change', () => {
  editedGuest = 0;
  customPuzzle = makeCustomPuzzle(Number(ui.count.value));
  loadPuzzle(customPuzzle);
});
ui.editGuest.addEventListener('change', () => {
  editedGuest = Number(ui.editGuest.value);
  renderEditor();
});
ui.name.addEventListener('input', () => {
  puzzle.names[editedGuest] = ui.name.value.trim();
  ui.editGuest.options[editedGuest].textContent = editorOptionLabel(editedGuest);
  renderBoard();
});
ui.name.addEventListener('blur', () => {
  ui.name.value = guestName(editedGuest);
});
loadPuzzle(openingPuzzle());
