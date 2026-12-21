import seed from "./card-annotation-review";

export { asked } from "./card-annotation-review";
/** The approved annotation example with its real drawing, whose drawing part a recording frame is noted against. */
export default async function seedDrawing(userDataDir: string): Promise<void> {
  await seed(userDataDir, { drawing: true });
}
