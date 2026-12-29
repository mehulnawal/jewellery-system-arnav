import { collection, doc, onSnapshot, writeBatch } from "firebase/firestore";
import { db } from "../firebase/config";

const STAFF = [
  { id: "daksh", name: "Daksh" },
  { id: "nikhil", name: "Nikhil" },
  { id: "bhaumik", name: "Bhaumik" },
  { id: "ashish-bhai", name: "Ashish Bhai" },
  { id: "akshay", name: "Akshay" },
  { id: "arnav", name: "Arnav" },
];
export const DEFAULT_STAFF_NAMES = STAFF.map((staff) => staff.name);

export function subscribeStaffList(onNames, onError, seedIfEmpty = false) {
  return onSnapshot(
    collection(db, "staffList"),
    (snapshot) => {
      if (snapshot.empty) onNames(DEFAULT_STAFF_NAMES);
      if (!snapshot.metadata.fromCache && snapshot.empty && seedIfEmpty) {
        const batch = writeBatch(db);
        STAFF.forEach((staff, index) => {
          batch.set(doc(db, "staffList", staff.id), {
            name: staff.name,
            order: index + 1,
          });
        });
        batch.commit().catch(onError);
        return;
      }
      if (snapshot.empty) return;
      const names = snapshot.docs
        .map((entry) => entry.data())
        .filter((entry) => typeof entry.name === "string" && entry.name.trim())
        .sort(
          (left, right) =>
            (Number(left.order) || 0) - (Number(right.order) || 0) ||
            left.name.localeCompare(right.name),
        )
        .map((entry) => entry.name.trim());
      onNames([...new Set(names)]);
    },
    (error) => {
      onNames(DEFAULT_STAFF_NAMES);
      onError(error);
    },
  );
}
