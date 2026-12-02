// usage (inside the server folder):  node check-suggestions.js "gopal ram"
const fs = require('fs');
const d = JSON.parse(fs.readFileSync(__dirname + '/data/family-tree.json', 'utf8'));
const me = 'user:' + String(process.argv[2] || '').trim().toLowerCase();
if (!d.persons[me]) { console.log('No such person:', me, '\nKnown:', Object.keys(d.persons).join(', ')); process.exit(); }
const name = id => (d.persons[id] ? d.persons[id].name : id);
const view = (d.views || {})[me] || {};
const accepted = view.accepted || [], ignored = view.ignored || [];
const rels = d.relationships || [];

const visible = new Set([me]);
rels.forEach(r => { if (r.a === me) visible.add(r.b); if (r.b === me) visible.add(r.a); });
accepted.forEach(id => d.persons[id] && visible.add(id));

console.log('\nRelationships saved on the server:');
rels.forEach(r => console.log('  ', r.type.padEnd(8), name(r.a), '->', name(r.b)));
console.log('\nOn', name(me) + "'s tree:", [...visible].map(name).join(', '));
console.log('Accepted before:', accepted.map(name).join(', ') || '(none)');
console.log('Ignored before :', ignored.map(name).join(', ') || '(none)');

console.log('\nSuggestion check:');
const everyone = new Set();
rels.forEach(r => { everyone.add(r.a); everyone.add(r.b); });
let any = false;
everyone.forEach(id => {
  if (visible.has(id)) return;
  const via = rels.filter(r => (r.a === id && visible.has(r.b)) || (r.b === id && visible.has(r.a)))
                  .map(r => name(r.a === id ? r.b : r.a));
  if (!via.length) { console.log('  ' + name(id) + ': NOT linked to anyone on your tree yet'); return; }
  if (ignored.includes(id)) { console.log('  ' + name(id) + ': HIDDEN - you pressed Ignore earlier (linked through ' + via[0] + ')'); return; }
  any = true; console.log('  ' + name(id) + ': SHOULD BE SUGGESTED (linked through ' + via[0] + ')');
});
if (!any) console.log('  -> no suggestion will be shown for', name(me));