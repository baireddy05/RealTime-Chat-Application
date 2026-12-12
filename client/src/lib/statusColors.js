// The server stores these legacy class strings. Keep them as wire values
// while rendering the same swatch in the picker and the story viewer.
export const statusColors = [
  { name: "Slate", value: "#364e5b", id: "bg-gradient-to-tr from-sky-500 to-indigo-600" },
  { name: "Damson", value: "#614450", id: "bg-gradient-to-tr from-violet-500 to-purple-600" },
  { name: "Juniper", value: "#3a5045", id: "bg-gradient-to-tr from-emerald-500 to-teal-600" },
  { name: "Copper", value: "#88462e", id: "bg-gradient-to-tr from-amber-500 to-rose-600" },
  { name: "Graphite", value: "#383635", id: "bg-gradient-to-tr from-slate-700 to-slate-900" },
];

const previousColors = {
  "bg-gradient-to-tr from-cyan-500 to-blue-600": "#315864",
  "bg-gradient-to-tr from-fuchsia-500 to-pink-600": "#814059",
  "bg-gradient-to-tr from-lime-500 to-emerald-600": "#485d39",
  "bg-gradient-to-tr from-violet-500 to-fuchsia-600": "#614450",
  "bg-gradient-to-tr from-emerald-400 to-teal-600": "#3a5045",
  "bg-gradient-to-tr from-amber-400 to-orange-500": "#88462e",
};

export function statusBackground(id) {
  return statusColors.find(color => color.id === id)?.value || previousColors[id] || statusColors[0].value;
}
