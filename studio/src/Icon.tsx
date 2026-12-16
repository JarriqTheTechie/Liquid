const paths: Record<string, string> = {
  rules: "M4 5h4v4H4zM12 7h8M4 15h4v4H4zM12 17h8M6 9v6",
  rig: "M9 3a2 2 0 104 0 2 2 0 10-4 0M11 5l1 5 5 3 4-1M12 10l-4 4-5-2m9-2-1 6-5 5m5-5 4 1 2 5",
  home: "M3 10l9-7 9 7v10h-6v-6H9v6H3z",
  folder: "M3 5h7l2 3h9v12H3z",
  plus: "M12 5v14M5 12h14",
  play: "M7 4l13 8-13 8z",
  stop: "M5 5h14v14H5z",
  save: "M3 3h16l2 2v16H3zM7 3v7h10V3M7 21v-7h10v7",
  map: "M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15m6-12v15",
  art: "M3 17l12-12 4 4L7 21l-5 1zM13 7l4 4",
  layers: "M2 8l10-5 10 5-10 5zM3 12l9 5 9-5M3 16l9 5 9-5",
  select: "M5 2l14 12-7 1 4 6-3 1-4-7-4 5z",
  paint: "M4 16L16 4l4 4L8 20l-5 1zM14 6l4 4",
  erase: "M3 13l9-10 9 8-10 10H9zM7 9l9 8",
  fill: "M3 11l9-9 9 9-9 9zM3 11h18M6 2l7 7M20 16q-3 4 0 5 3-1 0-5",
  rectangle: "M3 5h18v14H3z",
  place: "M12 22s8-8 8-14A8 8 0 004 8c0 6 8 14 8 14zM10 8a2 2 0 104 0 2 2 0 10-4 0",
  pan: "M5 12V8q0-3 3-2v5-7q1-2 3 0v7-8q2-2 3 0v8-6q2-2 3 0v7l2-3q3-1 2 2l-4 9H9l-6-6q-1-3 2-2z",
  grid: "M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18",
  fit: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
  undo: "M8 4L3 9l5 5M3 9h11a6 6 0 010 12",
  redo: "M16 4l5 5-5 5m5-5H10a6 6 0 000 12",
  minus: "M5 12h14",
  asset: "M3 3h18v18H3zM3 17l5-6 4 4 3-4 6 7M15 7h.1",
  visible: "M2 12q10-13 20 0-10 13-20 0zM9 12a3 3 0 106 0 3 3 0 10-6 0",
  hidden: "M3 3l18 18M2 12q5-7 9-6m3 0q5 1 8 6-3 4-6 5M5 15q4 4 8 3",
  close: "M5 5l14 14M5 19L19 5",
  copy: "M8 8h12v12H8zM4 15V4h11",
  controls: "M7 7h10c2 0 3 2 4 6l1 3c.5 2-1 3-3 2l-4-3H9l-4 3c-2 1-3.5 0-3-2l1-3c1-4 2-6 4-6zM6 11v4m-2-2h4m8-1h.01m3 2h.01",
  settings: "M3 6h9m5 0h4M3 12h2m5 0h11M3 18h11m5 0h2M12 3h5v6h-5zM5 9h5v6H5zM14 15h5v6h-5z",
  upload: "M12 17V3m-6 6l6-6 6 6M3 16v5h18v-5",
  check: "M3 12l6 6L21 5",
  arrow: "M5 12h14m-6-6l6 6-6 6",
  chev: "M7 9l5 5 5-5",
  trash: "M3 6h18M8 6V3h8v3M6 6l1 15h10l1-15M10 9v8m4-8v8",
  film: "M2 4h20v16H2zM6 4v16m12-16v16M2 9h4m-4 6h4m12-6h4m-4 6h4",
  paintbox: "M3 4h18v16H3zM6 14l4-5 3 3 2-2 4 5M15 7h.1",
  clock: "M12 3a9 9 0 100 18 9 9 0 100-18zM12 6v6l4 2",
  rotate: "M3 10a9 9 0 111 8M3 3v7h7",
  left: "M15 5l-7 7 7 7",
  up: "M6 14l6-6 6 6",
  down: "M6 10l6 6 6-6",
  search: "M3 10a7 7 0 1014 0 7 7 0 10-14 0M15 15l6 6",
  sparks: "M10 2l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 14l1 3 3 1-3 1-1 3-1-3-3-1 3-1z",
  export: "M12 3v12m-6-6l6 6 6-6M4 16v5h16v-5",
};
export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] ?? paths.asset} />
    </svg>
  );
}
export function Mark() {
  return <img className="brandmark" src="./brand/liquid.png" alt="" draggable={false}/>;
}

export function Wordmark() {
  return <span className="liquid-wordmark" role="img" aria-label="Liquid">
    <img className="on-light" src="./brand/liquid-on-light.webp" alt="" draggable={false}/>
    <img className="on-dark" src="./brand/liquid-on-dark.webp" alt="" draggable={false}/>
  </span>;
}
