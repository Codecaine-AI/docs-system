Every document has one primary reader purpose across any corpus, whether it serves a codebase, a Knowledge Session, a physical build, or research. Purpose transfers intent from the author to the reader with a clear completion signal. Supporting reasons and lookup details belong only when they help the reader finish that purpose.

## Structure

Documents divide into two postures by whether they track living truth or record a bounded point in time. Each posture contains four archetypes that answer a distinct reader question.

- **Evergreen Posture**

  - Evergreen pages state living current truth and stay updated as the subject changes.

  - This posture uses the four Diataxis modes of Reference, Concept and Design, How-To, and Tutorial.

- **Temporal Posture**

  - Temporal pages capture scoped or dated work and freeze once their event or decision concludes.

  - This posture covers Alignment Brief, Plan and Spec, Decision Record, and Run and Evidence Log.

Each row maps one document archetype to its posture, reader question, completion signal, and common typed blocks. Evergreen archetypes appear first, followed by Temporal archetypes.

**Document archetypes by posture**

| Archetype | Posture | Reader Question | Completion Signal | Typical Typed Blocks |
| --- | --- | --- | --- | --- |
| Reference | Evergreen | What are the exact facts, options, and limits? | Reader finds the exact fact or boundary | `state-shape`, `structured-table`, `file-tree` |
| Concept and Design | Evergreen | How does this system work and why is it shaped this way? | Reader explains the model and its tradeoffs | `canvas`, `stack`, `sequence`, `state-shape` |
| How-To | Evergreen | How do I complete this specific task? | Reader finishes the task with verified steps | numbered list, `code`, `callout` |
| Tutorial | Evergreen | How do I build this from start to finish? | Learner reaches a working visible result | numbered list, `code`, `image-grid` |
| Alignment Brief | Temporal | What problem are we solving and what is in scope? | Stakeholders agree on goals, bounds, and open choices | `structured-table`, `canvas`, `callout` |
| Plan and Spec | Temporal | What exact change will we build and how will we prove it? | Implementer builds without guessing the contract | `process-outline`, `state-shape`, `file-explorer`, `stack` |
| Decision Record | Temporal | What did we choose, why, and what did we reject? | Future reader understands the ruling and its constraints | `structured-table`, `callout`, `stack` |
| Run and Evidence Log | Temporal | What happened when we ran, tested, or built this? | Reviewer verifies the measured outcome and artifacts | `structured-table`, `code`, `image-grid` |

## The Rule

Choose one posture and one primary archetype before authoring a page. Purpose guides what belongs on the page, while the corpus's declared layout axis decides where the page lives.

- **Keep One Main Reader Task**

  - Give each page one primary reader task, and keep secondary context brief enough to serve that task.

  - Split and link to a new page when a secondary purpose becomes independently useful or interrupts the main task.

- **Separate Proposed Intent From Verified Fact**

  - State clearly whether a page describes proposed behavior, intended design, or observed current truth.

  - Cite real evidence, such as source files, traces, measurements, or test outputs, before claiming a design holds today.

- **Match Posture to Lifespan**

  - Update Evergreen pages when current truth changes, and keep change-log narration out of them.

  - Date or scope Temporal pages clearly, and move lasting contracts into Evergreen pages when the work closes.

- **Match Detail to the Archetype**

  - Show visible results in tutorials and link extended explanation, while keeping how-to guides direct for competent readers.

  - Present lookup facts directly in reference pages, and reserve alternatives and tradeoffs for design explanations and decision records.

- **Keep Standard Flows and Templates**

  - Keep the established standard flow of Structure, The Rule, and Why on standards and design pages.

  - Templates define a page's outer shape, while document purpose determines what belongs inside that shape.

> **Scope** — Software repositories choose one L1 axis and keep code maps separate from stable contracts. See Layout Patterns for organizing axes and Layered mechanics, Code Mapping and Decisions for code maps, and Structure for bundle folders.

## Why

A primary purpose gives every reader a predictable path across software repositories, Knowledge Sessions, physical builds, and research. Separating Evergreen truth from Temporal artifacts stops working plans and run logs from posing as live contracts.

Distinguishing proposed intent from verified fact stops readers from acting on an unbuilt design as if it were current behavior. Supporting reasons preserve the corpus requirement that decisions carry their why without turning every page into a tutorial or a catalog.

The Evergreen learning and work distinction comes from [Diataxis](https://diataxis.fr). The Technical Writing source skill records a fetch on 2026-07-18. This attribution does not claim a new fetch.
