import { type Comparison, block, bullet, group } from "../case"

const warning = (title: string, details: string[]) =>
  group(block("callout", { tone: "warning", title }), ...details.map(bullet))

const cake = ["Check that the center feels cool to the touch.", "Heat trapped inside can melt the first layer of icing."]
const booth = ["Scan the code and download the pictures to your phone.", "Selecting Finish deletes every picture from the booth."]
const rink = ["You can pay for admission by card at the gate.", "The rental desk takes cash only and charges $5 per pair of skates."]
const shelf = ["Weigh all the boxes together before storing them.", "A combined load over 8 kg can bend the top shelf."]
const studio = ["The front door locks at the end of the daytime shift.", "After 6 pm, visiting artists can use their passes only at the side entrance."]

export const titles: Comparison[] = [
  {
    id: "titles-cake-icing",
    title: "Icing a Cake",
    question: "Why should you wait to ice the cake?",
    A: [warning("Let the cake cool before icing it", cake)],
    B: [warning("A warm cake can melt the icing", cake)],
  },
  {
    id: "titles-photo-booth",
    title: "Photo Booth Session",
    question: "How can you keep your photos?",
    A: [warning("The booth erases your photos when the session ends", booth)],
    B: [warning("Save your photos before you end the session", booth)],
  },
  {
    id: "titles-skate-rental",
    title: "A Day at the Rink",
    question: "Which fee must you pay in cash?",
    A: [warning("Payment methods at the rink", rink)],
    B: [warning("Skate rentals are cash only", rink)],
  },
  {
    id: "titles-shelf-load",
    title: "Stocking the Shelves",
    question: "Can you put a 9 kg box on the top shelf?",
    A: [warning("The top shelf holds up to 8 kg", shelf)],
    B: [warning("Overloading the top shelf can bend it", shelf)],
  },
  {
    id: "titles-studio-entry",
    title: "Entering the Studio",
    question: "Which entrance should visiting artists use at 7 pm?",
    A: [warning("Studio entry for visiting artists", studio)],
    B: [warning("Studio entry after 6 pm", studio)],
  },
]
