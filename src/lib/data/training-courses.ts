import { createClient } from "@/lib/supabase/server";
import { TRAINING_COURSE_SELECT, courseFromRow, type CourseType } from "@/lib/training-matrix";

/** The company's trainings (Settings > Company > Training matrix), in their order. */
export async function loadTrainingCourses(): Promise<CourseType[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("training_course_types").select(TRAINING_COURSE_SELECT).is("deleted_at", null).order("sort_order").order("name");
  return ((data ?? []) as Record<string, unknown>[]).map(courseFromRow);
}
