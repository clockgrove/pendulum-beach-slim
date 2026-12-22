import test from "node:test";
import assert from "node:assert/strict";
import { conditions } from "../src/sea.js";

const day = (query, preset) => conditions(new URLSearchParams(query), preset);

test("weather defaults preserve the beach and offshore cameras", () => {
  const beach = day("");
  assert.deepEqual([beach.heightFraction, beach.clouds, beach.wind], [1, "clear", 6]);
  assert.equal(day("view=storm").wind, 17);
  assert.deepEqual(day("sun=NaN&clouds=fog&wind=Infinity"), beach);
  assert.equal(day("sun=-1&wind=-1").heightFraction, 0);
  assert.equal(day("sun=-1&wind=-1").wind, 0);
  assert.deepEqual(day("sun=2&wind=26"), { ...beach, wind: 25 });
});

test("explicit conditions override study lighting and wind independently", () => {
  const preset = { heightFraction: 0, clouds: "overcast", wind: 10 };
  const base = day("", preset);
  assert.deepEqual([base.heightFraction, base.clouds, base.wind], [0, "overcast", 10]);
  assert.deepEqual(day("sun=.34&clouds=scattered&wind=12.5", preset),
    { ...base, heightFraction: .34, clouds: "scattered", wind: 12.5 });
});

test("offshore cloud defaults yield to studies and explicit selections", () => {
  for (const [view, clouds] of [["storm", "overcast"], ["glitter", "scattered"]]) {
    const query = "view=" + view;
    const base = day(query);
    assert.equal(base.clouds, clouds);
    assert.deepEqual(day(query + "&clouds=clear"), { ...base, clouds: "clear" });
    const study = { clouds: "clear" };
    assert.deepEqual(day(query, study), { ...base, clouds: "clear" });
    assert.deepEqual(day(query + "&clouds=scattered", study), { ...base, clouds: "scattered" });
  }
});
