const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");

// Run the scheduled price sync without starting real jobs or contacting Discord.
async function sync(details) {
    let tick;
    const sent = [];
    const games = Object.keys(details);
    const modules = {
        "./steamlib": {
            getGamePrices: async () => Object.fromEntries(games.map(id => [
                id, { price_overview: { final: 500, discount_percent: 50 } }
            ])),
            getGameInfo: async id => ({ name: id, steam_appid: id, price_overview: details[id] })
        },
        "./dbwrapper": {
            getAllUsers: async () => ({ rowCount: 1, rows: [{ discordid: "user", gamelist: games.join("|") }] }),
            updateGame: async () => 1000
        },
        cron: { CronJob: class {
            constructor(schedule, callback, _, enabled) {
                if (enabled && callback.name === "gamePriceSync") tick = callback;
            }
        } },
        "discord.js": { EmbedBuilder: class {
            setTitle() { return this; }
            setDescription() { return this; }
            setImage() { return this; }
            setColor() { return this; }
            setURL() { return this; }
            addFields() { return this; }
        } }
    };
    const manager = {};
    vm.runInNewContext(readFileSync(require.resolve("../wishlist_module/manager"), "utf8"), {
        module: manager, require: name => modules[name]
    });
    manager.exports.wishlistSetup({
        channels: { cache: { get: () => ({ send: () => {} }) } },
        users: { fetch: async () => ({ send: async message => sent.push(message.content) }) }
    });
    await tick();
    return sent;
}

test("ignores discounts that disappeared between the price and detail requests", async () => {
    assert.deepEqual(await sync({ 1: { discount_percent: 0 } }), []);
});

test("missing price details do not prevent another game's sale notification", async () => {
    const sale = { discount_percent: 50, final_formatted: "$5" };
    assert.deepEqual(await sync({ 1: undefined, 2: sale }), ["**2** is on sale on Steam!"]);
});

test("summarizes games with confirmed discounts", async () => {
    const sale = { discount_percent: 50, final_formatted: "$5" };
    assert.deepEqual(await sync({ 1: sale, 2: sale }), ["Multiple games are on sale on Steam!"]);
});
