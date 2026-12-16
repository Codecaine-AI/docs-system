import { type Comparison, block, p } from "../case"

// Tool loans: the record goes above or below the calls that read and change it.
const loanIntro = p("A member borrows one tool at a time. The desk app keeps one record for each loan. The examples use the loan for tool DR-12.")
const toolCode = { name: "tool", type: "string", description: "Shelf code of the tool, such as `DR-12`." }
const loan = block("state-shape", {
  name: "ToolLoan",
  source: { path: "src/loan.ts", symbol: "ToolLoan" },
  fields: [
    toolCode,
    { name: "member", type: "string", description: "Card number of the borrower." },
    { name: "dueOn", type: "string", description: "Return date, written as `YYYY-MM-DD`." },
    { name: "renewals", type: "number", description: "Count of extensions so far. The limit is 2." },
  ],
  example: JSON.stringify({ tool: "DR-12", member: "M-4471", dueOn: "2027-03-09", renewals: 1 }),
})
function loanCall(method: string, kind: "query" | "action", returns: string, description: string) {
  return { name: `loan.${method}`, kind, description, params: [toolCode], returns, exampleCall: `loan.${method}("DR-12")` }
}
const loanCalls = block("interaction-surface", {
  title: "Loan Desk Calls",
  operations: [
    loanCall("canExtend", "query", "boolean", "Checks that `renewals` is below 2. Changes nothing."),
    loanCall("daysLeft", "query", "number", "Counts the days from today to `dueOn`. Changes nothing."),
    loanCall("extend", "action", "boolean", "Moves `dueOn` 7 days later and adds 1 to `renewals`. Refuses and returns `false` when `renewals` is 2."),
    loanCall("close", "action", "boolean", "Records the return and deletes the loan record. Returns `false` when the tool has no loan."),
  ],
})

// Bike returns: the returned object sits inside its operation or in a record of its own.
const dockCode = "D4"
const dockIntro = p(`A rider ends a ride at a dock. The dock service defines these calls in src/dock.ts. The examples return bike 88 to dock ${dockCode}.`)
const dockId = { name: "dock", type: "string", description: "Dock code painted on the stand, such as `" + dockCode + "`." }
const receiptFields = [
  { name: "minutes", type: "number", description: "Ride length, rounded up to a whole minute." },
  { name: "fee", type: "number", description: "Charge in cents. The first 30 minutes are free." },
  { name: "lock", type: '"closed" | "open"', description: "`closed` ends the ride. `open` means the dock did not grip the bike, and the ride still runs." },
  { name: "nextFree", type: "string | null", description: "Code of the nearest empty dock. `null` unless `lock` is `open`." },
]
const receiptExample = JSON.stringify({ minutes: 42, fee: 150, lock: "closed", nextFree: null })
const dockIsFree = {
  name: "dock.isFree", kind: "query",
  description: "Checks that the dock holds no bike. Changes nothing.",
  params: [dockId],
  returns: "boolean",
  exampleCall: `dock.isFree(${JSON.stringify(dockCode)})`,
}
const dockReturn = {
  name: "dock.return", kind: "action",
  description: "Locks the bike in the dock and charges the rider. When the lock stays open, it charges nothing.",
  params: [{ name: "bike", type: "number", description: "Number on the bike frame." }, dockId],
  returns: "ReturnReceipt",
  exampleCall: `dock.return(88, ${JSON.stringify(dockCode)})`,
}

// Washer: actions and events share one list in call order, or each kind gets its own list.
const washerIntro = p("The laundry room app controls one washer. The examples start with the door closed and the drum empty.")
type Described = { name: string, type: string, description: string }
function washerEvent(method: string, description: string, arg: string, type: string, payload: string, fields: [Described, ...Described[]]) {
  return {
    name: `washer.${method}`, kind: "event", description,
    params: [{
      name: "listener", type: `(${arg}: ${type}) => void`, description: "Function that the washer runs for each notice.",
      fields: [{ name: arg, type, description: payload, fields }],
    }],
    returns: "() => void",
    exampleCall: `washer.${method}((${arg}) => {\n  console.log(${arg}.${fields[0].name})\n})`,
  }
}
const washerStart = {
  name: "washer.start", kind: "action",
  description: "Locks the door and starts the cycle. Refuses and returns `false` when the door is open.",
  params: [{ name: "program", type: "string", description: "Name of the cycle, such as `cotton-40`." }],
  returns: "boolean",
  exampleCall: 'washer.start("cotton-40")',
}
const washerStop = {
  name: "washer.stop", kind: "action",
  description: "Stops the cycle and starts to drain the drum. The door stays locked. Returns `false` when no cycle runs.",
  returns: "boolean",
  exampleCall: "washer.stop()",
}
const washerDrained = washerEvent(
  "onDrained",
  "Tells the listener that the drum is empty. From then on, `washer.unlock` succeeds. Call the returned function to stop the notices.",
  "note", "DrainNote", "Notice that the washer sends once for each drain.",
  [
    { name: "reason", type: '"done" | "stopped" | "fault"', description: "`done` after a full cycle, `stopped` after `washer.stop`, `fault` after a sensor fault." },
    { name: "seconds", type: "number", description: "Time that the drain took." },
  ],
)
const washerUnlock = {
  name: "washer.unlock", kind: "action",
  description: "Unlocks the door. Refuses and returns `false` while the drum holds water.",
  returns: "boolean",
  exampleCall: "washer.unlock()",
}
const washerFault = washerEvent(
  "onFault",
  "Tells the listener that a sensor found a fault. The washer stops by itself and drains. Call the returned function to stop the notices.",
  "fault", "Fault", "Notice that the washer sends once for each fault.",
  [{ name: "code", type: "string", description: "Sensor code from the service manual, such as `E21` for a blocked filter." }],
)

// Dinner order: the rule for an omitted or null drink sits on the field row or on the record.
const orderIntro = p("The kitchen display reads one record for each table.")
const drinkRule = {
  record: "An omitted drink means the server must still ask the guest. A null drink means the guest wants no drink with that course.",
  field: " When omitted, the server must still ask the guest. `null` means the guest wants no drink with this course.",
}
const order = (ruleOnField: boolean) => block("state-shape", {
  name: "DinnerOrder",
  ...(ruleOnField ? {} : { description: drinkRule.record }),
  source: { path: "src/order.ts", symbol: "DinnerOrder" },
  fields: [
    { name: "table", type: "number", description: "Table number on the floor plan." },
    {
      name: "courses", type: "Course[]", description: "One entry for each course, in serving order.",
      fields: [
        { name: "name", type: "string", description: "Slot in the meal, such as `main`." },
        { name: "dish", type: "string", description: "Menu code of the dish, such as `trout`." },
        { name: "drink", type: "string | null", required: false, description: `Menu code of the paired drink.${ruleOnField ? drinkRule.field : ""}` },
      ],
    },
  ],
  example: JSON.stringify({
    table: 12,
    courses: [
      { name: "starter", dish: "beet-salad", drink: "pear-soda" },
      { name: "main", dish: "trout" },
      { name: "dessert", dish: "plum-tart", drink: null },
    ],
  }),
})

// Price tags: the refusal of a stale write sits in the operation or in a sentence above the list.
const tagIntro = p("Two tills can edit the same shelf tag. The examples start from the tag for plums.")
const tagRefusal = {
  above: "tag.setPrice refuses and returns false when version is not the current one.",
  inside: " Refuses and returns `false` when `version` is not the current one.",
}
const tagItem = { name: "item", type: "string", description: "Stock code on the shelf edge, such as `plums`." }
const tag = block("state-shape", {
  name: "PriceTag",
  source: { path: "src/tag.ts", symbol: "PriceTag" },
  fields: [
    tagItem,
    { name: "cents", type: "number", description: "Price of one kilogram, in cents." },
    { name: "version", type: "number", description: "Count of price changes. Starts at 1 for a new tag." },
  ],
  example: JSON.stringify({ item: "plums", cents: 450, version: 7 }),
})
const tagCalls = (refusalInside: boolean) => block("interaction-surface", {
  title: "Price Tag Calls",
  operations: [
    {
      name: "tag.read", kind: "query",
      description: "Returns the tag as it is now. Changes nothing.",
      params: [tagItem],
      returns: "PriceTag",
      exampleCall: 'tag.read("plums")',
    },
    {
      name: "tag.setPrice", kind: "action",
      description: `Sets \`cents\` and adds 1 to \`version\`.${refusalInside ? tagRefusal.inside : ""}`,
      params: [
        tagItem,
        { name: "cents", type: "number", description: "New price of one kilogram, in cents." },
        { name: "version", type: "number", description: "The `version` that `tag.read` returned." },
      ],
      returns: "boolean",
      exampleCall: 'tag.setPrice("plums", 395, 7)',
    },
    {
      name: "tag.print", kind: "action",
      description: "Sends the tag to the label printer. Changes no field. Returns `false` when the printer is offline.",
      params: [tagItem],
      returns: "boolean",
      exampleCall: 'tag.print("plums")',
    },
  ],
})

export const recordActions: Comparison[] = [
  {
    id: "ra-tool-loans",
    title: "Loan records and renewals",
    question: "Which call tells you how many days remain without changing the loan, and which two fields change when you extend it?",
    A: [loanIntro, loan, loanCalls],
    B: [loanIntro, loanCalls, loan],
  },
  {
    id: "ra-bike-returns",
    title: "Bike dock returns",
    question: "In the example result of dock.return, which field shows that the ride ended, and what fee does the rider pay?",
    A: [
      dockIntro,
      block("interaction-surface", { title: "Dock Calls", operations: [dockIsFree, dockReturn] }),
      block("state-shape", {
        name: "ReturnReceipt",
        source: { path: "src/dock.ts", symbol: "ReturnReceipt" },
        fields: receiptFields,
        example: receiptExample,
      }),
    ],
    B: [
      dockIntro,
      block("interaction-surface", {
        title: "Dock Calls",
        operations: [dockIsFree, { ...dockReturn, returnShape: { fields: receiptFields, example: receiptExample } }],
      }),
    ],
  },
  {
    id: "ra-washer-cycle",
    title: "Laundry room washer",
    question: "You stopped a cycle early. Which notice must arrive before washer.unlock succeeds, and what does washer.unlock return before then?",
    A: [
      washerIntro,
      block("interaction-surface", {
        title: "Washer Operations",
        operations: [washerStart, washerStop, washerDrained, washerUnlock, washerFault],
      }),
    ],
    B: [
      washerIntro,
      block("interaction-surface", { title: "Washer Actions", operations: [washerStart, washerStop, washerUnlock] }),
      block("interaction-surface", { title: "Washer Events", operations: [washerDrained, washerFault] }),
    ],
  },
  {
    id: "ra-dinner-drinks",
    title: "Dinner orders",
    question: "For which course must the server still ask about a drink, and which course gets no drink?",
    A: [orderIntro, order(false)],
    B: [orderIntro, order(true)],
  },
  {
    id: "ra-price-tags",
    title: "Farm shop price tags",
    question: "You read the plum tag, then another till changes its price. What does your tag.setPrice call return, and which call must you make before you try again?",
    A: [tagIntro, tag, tagCalls(true)],
    B: [tagIntro, tag, p(tagRefusal.above), tagCalls(false)],
  },
]
