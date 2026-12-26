// Shared look and the diagram kit.
// Heading font: change this one line to use another licensed face.
#let display = "Flex Display"
#let labelf = "Flex Label"
#let ink = rgb("#202124")
#let mute = rgb("#5f6368")
#let accent = rgb("#0284c7")
#let soft = rgb("#f2f4f6")
#let tint = rgb("#e3f2fb")
#let wirec = rgb("#a3a9b0")

#let gh(repo) = box(link("https://github.com/" + repo, repo.split("/").last()))
#let spec-table(cols, ..cells) = block(breakable: false, table(columns: cols, stroke: none, inset: (x: 0pt, y: 4.4pt), column-gutter: 14pt, ..cells))
#let th(t) = text(fill: mute, size: 8.4pt, tracking: 0.06em, upper(t))

// A node is (x, y, w, h, title, sub, kind), in millimetres.
#let node(n) = {
  let (x, y, w, h, title, sub, kind) = n
  let fills = (soft: soft, key: accent, ink: ink, ask: tint, ghost: white)
  let dark = kind == "key" or kind == "ink"
  place(top + left, dx: x * 1mm, dy: y * 1mm, box(
    width: w * 1mm, height: h * 1mm, fill: fills.at(kind),
    radius: if kind == "ask" { h * 0.5mm } else { 3.4mm },
    stroke: if kind == "ghost" { (paint: wirec, thickness: 0.7pt, dash: "dashed") } else { none },
    inset: (x: 2mm), align(center + horizon, {
      set par(leading: 0.42em, spacing: 0.42em)
      text(font: labelf, size: 9.6pt, fill: if dark { white } else { ink }, title)
      if sub != none { linebreak(); text(size: 8pt, fill: if dark { white.transparentize(12%) } else { mute }, sub) }
    })))
}
#let port(n, side, off) = {
  let (x, y, w, h) = n.slice(0, 4)
  if side == "r" { (x + w, y + h / 2 + off) } else if side == "l" { (x, y + h / 2 + off) }
  else if side == "t" { (x + w / 2 + off, y) } else { (x + w / 2 + off, y + h) }
}
#let dirs = (r: (1, 0), l: (-1, 0), t: (0, -1), b: (0, 1))
// A smooth wire that leaves and arrives square to each side.
#let wire(p, sp, q, sq, key: false, dash: false, pull: 0.5, kmin: 3) = {
  let (dx, dy) = (calc.abs(q.at(0) - p.at(0)), calc.abs(q.at(1) - p.at(1)))
  let k = calc.max(kmin, pull * (if sp in ("l", "r") and sq in ("l", "r") { dx } else if sp in ("t", "b") and sq in ("t", "b") { dy } else { calc.max(dx, dy) }))
  let (a, b) = (dirs.at(sp), dirs.at(sq))
  let e = (q.at(0) + b.at(0) * 1.7, q.at(1) + b.at(1) * 1.7)
  let pt(v) = (v.at(0) * 1mm, v.at(1) * 1mm)
  let c = if key { accent } else { wirec }
  place(top + left, curve(stroke: (paint: c, thickness: if key { 1.5pt } else { 1pt }, cap: "round", dash: if dash { "dashed" } else { none }),
    curve.move(pt(p)),
    curve.cubic(pt((p.at(0) + a.at(0) * k, p.at(1) + a.at(1) * k)), pt((e.at(0) + b.at(0) * k, e.at(1) + b.at(1) * k)), pt(e))))
  let n = (-b.at(1), b.at(0))
  place(top + left, polygon(fill: c, pt(q),
    pt((q.at(0) + b.at(0) * 2.3 + n.at(0) * 1.15, q.at(1) + b.at(1) * 2.3 + n.at(1) * 1.15)),
    pt((q.at(0) + b.at(0) * 2.3 - n.at(0) * 1.15, q.at(1) + b.at(1) * 2.3 - n.at(1) * 1.15))))
}
#let note(x, y, t, c: mute, w: 40, a: center) = place(top + left, dx: x * 1mm, dy: y * 1mm, box(width: w * 1mm, align(a, { set par(leading: 0.4em); text(size: 8pt, fill: c, t) })))
// Wires are (from, side, to, side, options).
#let dia(h, ns, ws, extra: none) = block(width: 100%, height: h * 1mm, breakable: false, above: 14pt, below: 14pt, {
  for w in ws {
    let o = if w.len() > 4 { w.at(4) } else { (:) }
    wire(port(ns.at(w.at(0)), w.at(1), o.at("fo", default: 0)), w.at(1),
         port(ns.at(w.at(2)), w.at(3), o.at("to", default: 0)), w.at(3),
         key: o.at("key", default: false), dash: o.at("dash", default: false), pull: o.at("pull", default: 0.5), kmin: o.at("kmin", default: 3))
  }
  for n in ns.values() { node(n) }
  extra
})
#let cap(t) = block(above: 6pt, below: 14pt, text(size: 8.8pt, fill: mute, t))
