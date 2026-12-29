const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const vm = require("node:vm");

// Node 22.13+. Run the price queries in memory without connecting to a bot
// database. Deferring each query lets overlapping syncs read the same price.
function setup(t) {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    db.exec("CREATE TABLE wishlist_games (gameid VARCHAR(255) PRIMARY KEY, lastprice VARCHAR(255))");
    class Client {
        query(sql, params, callback) {
            const result = Promise.resolve().then(() => {
                const statement = db.prepare(sql);
                const bindings = Object.fromEntries(params.map((value, i) => ["$" + (i + 1), String(value)]));
                if (sql.startsWith("SELECT")) {
                    const rows = statement.all(bindings);
                    return { rowCount: rows.length, rows };
                }
                return { rowCount: statement.run(bindings).changes };
            });
            if (callback) return result.then(rows => callback(null, rows), callback);
            return result;
        }
    }

    const bot = { exports: {} };
    vm.runInNewContext(readFileSync(join(__dirname, "../bot/database.js"), "utf8"), {
        module: bot,
        require: name => name === "pg" ? { Client } : {},
        process: { env: {} },
        console: { log() {} },
        setInterval() {},
    });
    return bot.exports.w_updateGame;
}

test("overlapping syncs only report a price drop once", async (t) => {
    const update = setup(t);
    assert.equal(await update("123", 2000), -1);
    const prices = await Promise.all([update("123", 1000), update("123", 1000)]);
    assert.equal(prices.filter(previous => previous > 1000).length, 1);
    assert.equal(await update("123", 1000), 1000);
});

test("two first sightings do not conflict or announce a sale", async (t) => {
    const update = setup(t);
    assert.deepEqual(await Promise.all([update("123", 500), update("123", 500)]), [-1, -1]);
    assert.equal(await update("123", 500), 500);
});

test("a later sale is eligible again after a price increase", async (t) => {
    const update = setup(t);
    await update("123", 500);
    assert.equal(await update("123", 1000), 500);
    assert.equal(await update("123", 500), 1000);
});
