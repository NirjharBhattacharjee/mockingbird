import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LineChart } from "../src/components/line-chart.tsx";

test("a chart with no days draws nothing, not paths of NaN", () => {
  const html = renderToStaticMarkup(
    createElement(LineChart, { points: [], label: "Tokens", onMark: () => {} }),
  );
  expect(html).toBe("");
  const one = renderToStaticMarkup(
    createElement(LineChart, {
      points: [{ key: "a", label: "1", value: 3, said: "one" }],
      label: "Tokens",
      onMark: () => {},
    }),
  );
  expect(one).not.toContain("NaN");
});
