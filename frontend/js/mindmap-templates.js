/* The template gallery. Each entry: category, name, description, extra search words, and what it makes.
   In outlines two spaces make a sub-branch, "Kind: " sets the type, "* " marks a right answer and {name} adds an icon. */
const Templates = (() => {
  const list = [];
  const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const put = (cat, name, about, words, make, more = {}) => list.push({ id: slug(name), cat, name, about, words, make, ...more });
  const tree = (root, lines, look = {}) => () => ({ root: node(root, 'topic', linesToNodes(lines)), theme: 'colorful', ...look });
  const flow = (boxes, arrows, look = {}) => () => ({ ...stepsToFlow('', boxes, arrows), ...look });
  /* Areas side by side with boxes in them: [heading, colour, boxes]. */
  const board = (areas, across, look = {}, w = 280) => () => {
    const ch = [], rows = Math.ceil(areas.length / across); let y = 0;
    for (let r = 0; r < rows; r++) {
      const line = areas.slice(r * across, (r + 1) * across), h = 74 + Math.max(2, ...line.map(a => a[2].length)) * 62;
      line.forEach(([t, col, items], c) => { const x = c * (w + 22); ch.push(node(t, 'topic', [], { sh: 'zone', w, h, x, y: y + h / 2, ...(col ? { col } : {}) })); items.forEach((i, k) => ch.push(node(i, 'topic', [], { x, y: y + 88 + k * 62 }))); });
      y += h + 22;
    }
    return { type: 'flow', root: node('', 'topic', ch), ...look };
  };
  const charted = (root, type, rows, lines, look) => () => { const m = tree(root, lines, look)(); m.root.ch.unshift(node('Edit this chart with your numbers', 'topic', [], { chart: { type, rows }, side: 1 })); m.root.ch.forEach((c, i) => c.side = i % 2 ? -1 : 1); return m; };

  // Mind maps
  put('Mind maps', 'Blank mind map', 'Start from one idea', 'empty new', tree('My topic', '', { theme: 'sapphire' }));
  put('Mind maps', 'Brainstorm', 'Collect ideas first, sort them later', 'ideas think', tree('Our question', 'Easy ideas {lightbulb}\n  Idea\n  Idea\nBig ideas {star}\n  Idea\n  Idea\nUnusual ideas {favorite}\n  Idea\nQuestion: What are we missing?\nNext steps {flag}\n  Task: First thing to try'), { top: 1 });
  put('Mind maps', 'Compare two things', 'What is the same and what is different', 'comparison versus', tree('A and B', 'Only A\n  Point\n  Point\nBoth\n  Point\n  Point\nOnly B\n  Point\n  Point\nWhich one, and why'));
  put('Mind maps', 'Problem and causes', 'Find why something keeps happening', 'root cause why fishbone', tree('The problem', 'People {groups}\n  Possible cause\nTime {schedule}\n  Possible cause\nMoney {payments}\n  Possible cause\nPlace {location_on}\n  Possible cause\nWay of working {edit_note}\n  Possible cause\nMain cause {flag}\n  Task: What we will change'));
  put('Mind maps', 'Book summary', 'Main ideas of a kitab or any book', 'reading notes kitab', tree('Book title', 'Writer {person}\nMain idea {lightbulb}\nChapters {menu_book}\n  First chapter\n  Second chapter\nWord meaning: New words\nLines to remember\nWhat I learned\nQuestion: Still unclear'));
  put('Mind maps', 'Family tree', 'Generations from top to bottom', 'khandan family relatives', tree('Grandparents', 'Son or daughter\n  Grandchild\n  Grandchild\nSon or daughter\n  Grandchild\nSon or daughter\n  Grandchild\n  Grandchild', { dir: 'down', line: 'elbow', theme: 'jade' }));
  // Workflows
  put('Workflows', 'Blank workflow', 'Start with one step', 'empty new flowchart', flow([['start', 'Start']], []));
  put('Workflows', 'Approval', 'Ask, check, approve or send back', 'permission request flowchart', flow([['start', 'Request comes in'], ['step', 'Check the details'], ['decision', 'Approved?'], ['step', 'Do the work'], ['step', 'Ask for changes'], ['start', 'Finished']], [[0, 1], [1, 2], [2, 3, 'Yes'], [2, 4, 'No'], [4, 1], [3, 5]]), { top: 1 });
  put('Workflows', 'How to do something', 'Steps for a guide or training', 'guide sop training instructions', flow([['start', 'Before you begin'], ['step', 'First step'], ['step', 'Second step'], ['decision', 'Did it work?'], ['start', 'Done'], ['step', 'What to try']], [[0, 1], [1, 2], [2, 3], [3, 4, 'Yes'], [3, 5, 'No'], [5, 2]]));
  put('Workflows', 'Event registration', 'From announcement to entry at the door', 'sign up form tickets', flow([['start', 'Announce the event'], ['step', 'Person fills the form'], ['decision', 'Seats left?'], ['step', 'Confirm the seat'], ['step', 'Add to waiting list'], ['step', 'Send a reminder'], ['start', 'Check in at the door']], [[0, 1], [1, 2], [2, 3, 'Yes'], [2, 4, 'No'], [3, 5], [5, 6]]));
  put('Workflows', 'Order and delivery', 'For a shop or home business', 'business customer sale', flow([['start', 'Customer orders'], ['decision', 'In stock?'], ['step', 'Take payment'], ['step', 'Tell the customer the date'], ['step', 'Pack the order'], ['step', 'Deliver'], ['start', 'Ask for feedback']], [[0, 1], [1, 2, 'Yes'], [1, 3, 'No'], [2, 4], [4, 5], [5, 6]]));
  put('Workflows', 'Welcome a volunteer', 'From first contact to regular khidmat', 'join member onboarding khidmat', flow([['start', 'Person offers to help'], ['step', 'Talk about skills and time'], ['step', 'Choose a khidmat'], ['step', 'Pair with someone experienced'], ['decision', 'Comfortable alone?'], ['step', 'More practice'], ['start', 'Regular volunteer']], [[0, 1], [1, 2], [2, 3], [3, 4], [4, 6, 'Yes'], [4, 5, 'No'], [5, 3]]));
  put('Workflows', 'Who does what', 'Steps passed between three people or teams', 'swimlane handover process roles', () => {
    const m = stepsToFlow('', [['start', 'Request'], ['step', 'Write it down'], ['step', 'Do the work'], ['decision', 'Good?'], ['start', 'Hand over']], [[0, 1], [1, 2], [2, 3], [3, 4, 'Yes'], [3, 2, 'No']]), at = [[0, 0], [240, 0], [240, 150], [520, 150], [520, 300]];
    m.dir = 'right'; m.root.ch.forEach((n, i) => { [n.x, n.y] = at[i]; }); [['Person asking', 0, 'blue'], ['Team', 150, 'green'], ['In charge', 300, 'purple']].forEach(([t, y, col]) => m.root.ch.push(node(t, 'topic', [], { sh: 'zone', w: 880, h: 136, x: 230, y, col }))); return m;
  });
  // Charts and diagrams
  put('Charts', 'Organisation chart', 'Who leads what', 'org chart team structure', tree('Head', 'First team\n  Person\n  Person\nSecond team\n  Person\n  Person\nThird team\n  Person', { dir: 'down', line: 'elbow', theme: 'sapphire' }));
  put('Charts', 'Timeline', 'Events in order', 'dates history tarikh', tree('Timeline', 'First date\n  What happened\nSecond date\n  What happened\n  Who was there\nThird date\n  What happened\nFourth date\n  What happened', { dir: 'timeline' }), { top: 1 });
  put('Charts', 'Bar chart', 'Compare amounts', 'graph numbers data', charted('Compare', 'bar', [['First', 42], ['Second', 35], ['Third', 27], ['Fourth', 14]], 'What it shows\nWhere the numbers come from', { theme: 'sapphire' }), { top: 1 });
  put('Charts', 'Pie chart', 'Parts of a whole', 'donut share graph percent data', charted('Shares', 'pie', [['First', 45], ['Second', 30], ['Third', 15], ['Fourth', 10]], 'What it shows\nWhere the numbers come from', { theme: 'sapphire' }));
  put('Charts', 'Line chart', 'Change over time', 'graph trend months data', charted('Over time', 'line', [['Jan', 12], ['Feb', 18], ['Mar', 15], ['Apr', 24], ['May', 30]], 'What it shows\nWhere the numbers come from', { theme: 'sapphire' }));
  put('Charts', 'Venn diagram', 'What two things share', 'circles overlap compare', () => ({ type: 'flow', root: node('', 'topic', [node('First', 'topic', [], { sh: 'zone', rd: 1, w: 440, h: 440, x: -130, y: 0, col: 'blue' }), node('Second', 'topic', [], { sh: 'zone', rd: 1, w: 440, h: 440, x: 130, y: 0, col: 'gold' }), ...[[-230, -40, 'Only first'], [-230, 40, 'Only first'], [0, -40, 'Both'], [0, 40, 'Both'], [230, -40, 'Only second'], [230, 40, 'Only second']].map(([x, y, t]) => node(t, 'topic', [], { x, y }))]) }));
  put('Charts', 'SWOT', 'Strengths, weaknesses, chances and dangers', 'analysis business strategy', board([['Strengths', 'green', ['What we do well', 'What we have']], ['Weaknesses', 'red', ['What we lack', 'What is slow']], ['Opportunities', 'blue', ['What is opening up', 'Who could help']], ['Threats', 'orange', ['What could go wrong', 'Who else does this']]], 2));
  put('Charts', 'Good and bad points', 'Weigh both sides before deciding', 'pros cons decision', board([['For', 'green', ['Reason', 'Reason', 'Reason']], ['Against', 'red', ['Reason', 'Reason', 'Reason']]], 2));
  put('Charts', 'Priority grid', 'What to do now, plan, pass on or drop', 'eisenhower matrix urgent important', board([['Urgent and important: do now', 'red', ['Task']], ['Important, not urgent: plan', 'blue', ['Task']], ['Urgent, not important: pass on', 'gold', ['Task']], ['Neither: drop', '', ['Task']]], 2, {}, 300));
  // Planning
  put('Planning', 'Project plan', 'Aim, people, tasks and dates', 'manage work', tree('Project', 'Aim {flag}\nPeople {groups}\n  Who leads\n  Who helps\nTask: Things to do\n  Task: First task\n  Task: Second task\nDates {calendar_month}\n  Start\n  Finish\nBudget {payments}\nQuestion: Still to decide'));
  put('Planning', 'Task board', 'Move each task from to do to done', 'kanban trello todo', board([['To do', 'blue', ['Task', 'Task', 'Task']], ['Doing', 'gold', ['Task', 'Task']], ['Done', 'green', ['Task']]], 3), { top: 1 });
  put('Planning', 'Week planner', 'One column for each day', 'calendar schedule timetable', board([['Monday', 'blue'], ['Tuesday', 'teal'], ['Wednesday', 'green'], ['Thursday', 'gold'], ['Friday', 'orange'], ['Saturday', 'pink'], ['Sunday', 'purple']].map(([d, c]) => [d, c, ['Add a plan', 'Add a plan']]), 4, {}, 220));
  put('Planning', 'Plan an event', 'Programme, people and tasks', 'function party wedding shaadi', tree('Event', 'Date and place {location_on}\nPeople {groups}\n  Guests\n  Helpers\nProgramme {schedule}\n  Beginning\n  Main part\n  Closing\nTask: Things to do\n  Task: Book the place\n  Task: Send invitations\nBudget {payments}\nQuestion: Still to decide'));
  put('Planning', 'Meeting notes', 'Points, decisions and who does what', 'minutes agenda', tree('Meeting', 'Date and people {groups}\nPoints discussed {edit_note}\n  Point\n  Point\nDecisions {check_circle}\n  Decision\nTask: Who does what\n  Task: Name and task\nQuestion: For next time'));
  put('Planning', 'Budget', 'Where the money goes', 'money expenses kharcha', charted('Budget', 'pie', [['Food', 40], ['Place', 25], ['Travel', 20], ['Other', 15]], 'Money coming in {payments}\n  Amount\nMoney going out\n  Item and amount\n  Item and amount\nTask: Bills to pay', { theme: 'jade' }));
  put('Planning', 'Travel plan', 'Days, tickets, stay and packing', 'trip safar holiday', tree('Trip', 'Day by day {calendar_month}\n  First day\n  Second day\nTickets {payments}\nWhere we stay {home}\nPeople and phone numbers {call}\nTask: Packing\n  Task: Passport and papers\n  Task: Medicine'));
  // Learning
  put('Learning', 'Quiz', 'Your own questions, marked automatically', 'test exam mcq', tree('Quiz', 'Question: How many days are in a leap year?\n  365\n  * 366\n  367\nQuestion: Write your question here\n  * The right answer\n  A wrong answer\n  Another wrong answer', { theme: 'sapphire' }), { top: 1 });
  put('Learning', 'Study notes', 'Turns into flashcards and a quiz', 'revision student exam', tree('Subject', 'First part\n  Point to remember\n  Another point\nSecond part\n  Point to remember\n  Another point\nWord meaning: Words to learn\nQuestion: What should I ask?'));
  put('Learning', 'Lesson plan', 'Prepare a class', 'teacher madrasa sabaq', tree('Lesson', 'Aim {flag}\nHow to begin {lightbulb}\nExplain {school}\n  Main point\n  Example\nActivity {groups}\nQuestion: What should I ask the students?\nTask: Homework'));
  put('Learning', 'Concept map', 'Ideas joined by words that explain the link', 'science links relation', () => { const m = stepsToFlow('', [['step', 'Sun'], ['step', 'Sea'], ['step', 'Cloud'], ['step', 'Rain'], ['step', 'Plants']], [[0, 1, 'warms'], [1, 2, 'rises to make'], [2, 3, 'brings'], [3, 4, 'waters']]); m.line = 'curve'; [[-280, 0], [0, 0], [280, 0], [280, 170], [0, 170]].forEach(([x, y], i) => { Object.assign(m.root.ch[i], { x, y, col: ['gold', 'blue', 'purple', 'teal', 'green'][i] }); }); return m; });
  put('Learning', 'Story map', 'People, place, beginning, middle and end', 'reading writing children', tree('Story', 'Beginning\n  Who and where\nProblem\n  What goes wrong\nMiddle\n  What they try\nEnding\n  How it is solved\nLesson\n  What we learn', { dir: 'timeline' }));
  put('Learning', 'Word and its root', 'One Arabic word, its root and forms', 'lughat arabic grammar sarf', tree('Word', 'Root letters\nMeanings\nRelated words\nWhere it comes in the Quran\nUse in a sentence', { theme: 'maroon' }));
  // Displays
  put('Displays', 'Notice board', 'Announcements that play on a screen', 'tv announcement elaan', tree('Notices', 'This week {calendar_month}\n  First notice\n  Second notice\nComing up {star}\n  Date and event\nReminders {warning}\n  Write a reminder'), { top: 1 });
  put('Displays', 'Programme of the day', 'What happens and when', 'schedule event screen', tree('Today', 'Morning\n  Time and item\n  Time and item\nAfternoon\n  Time and item\nEvening\n  Time and item\n  Time and item', { dir: 'timeline', theme: 'night' }));
  put('Displays', 'Welcome screen', 'Introduce a place, team or project', 'about us introduction', tree('Welcome', 'Who we are {groups}\nWhat we do {star}\n  First thing\n  Second thing\nWhere to go {location_on}\nWho to ask {person}', { theme: 'maroon' }));
  put('Displays', 'Menu of the day', 'Dishes for a thaal, jaman or shop', 'food jaman thaal restaurant', tree('Today’s menu', 'Meethas\n  Dish\nKharas\n  Dish\n  Dish\nMain\n  Dish\n  Dish\nDrinks\n  Drink', { theme: 'jade' }));
  // Deeni
  put('Deeni', 'Topic with deeni view', 'Quran, narrations, meaning and adab around any subject', 'islam islamic hadith', text => tree('My topic', text, { theme: 'sapphire' })(), { deeni: 1, top: 1 });
  put('Deeni', 'Surah study', 'Themes, key ayat, words and lessons', 'quran tafsir tadabbur', tree('Surah name', 'When and why it was revealed\nMain themes\nKey ayat {auto_stories}\nWord meaning: Words to learn\nLessons {lightbulb}\nTask: What I will act on\nQuestion: What should I ask?', { theme: 'jade' }));
  put('Deeni', 'Majlis or waaz notes', 'Capture a bayan, tidy it afterwards', 'bayan sabaq lecture ashara', tree('Majlis title', 'Date and place {calendar_month}\nMain subject\nAyat recited {auto_stories}\nNarrations and sayings\nEvents and stories\nPoints to remember {star}\nTask: What I will act on', { theme: 'maroon' }));
  put('Deeni', 'Person or event in tarikh', 'A life or an event, with sources', 'history biography', tree('Name', 'Birth and family\nTeachers\nMain events\nWritings\nSayings\nLessons\nSources {menu_book}', { theme: 'sapphire' }));
  put('Deeni', 'Daily amal', 'A list to tick, morning to night', 'namaz tasbeeh habits tracker', tree('My day', 'Task: Morning\n  Task: Write an amal\n  Task: Write an amal\nTask: Afternoon\n  Task: Write an amal\nTask: Evening\n  Task: Write an amal\n  Task: Write an amal', { theme: 'jade' }));
  put('Deeni', 'Ziyarat trip', 'Places, days, group and things to carry', 'safar travel karbala', tree('Ziyarat', 'Places to visit {mosque}\n  Place\n  Place\nDay by day {calendar_month}\nGroup {groups}\nWhat to read there {menu_book}\nTask: Things to carry', { theme: 'maroon' }));

  const cats = [...new Set(list.map(t => t.cat))];
  const find = q => { const w = q.toLowerCase().trim().split(/\s+/); return list.filter(t => { const s = `${t.name} ${t.about} ${t.cat} ${t.words}`.toLowerCase(); return w.every(x => s.includes(x)); }); };
  const make = (t, branches) => cleanMap({ ...t.make(branches), title: t.name.startsWith('Blank') ? (t.cat === 'Workflows' ? 'Untitled workflow' : 'Untitled map') : t.name });
  return { list, cats, find, make, get: id => list.find(t => t.id === id) };
})();
