import { Redirect } from 'expo-router';
import { DEV_LABS } from '@/lib/flags';
import { PetLab } from '@/pet/PetLab';

/** Dev page for the mood pet: `/petlab?demo` in the web preview. A release build sends the path to Today. */
export default function PetLabRoute() {
  if (!DEV_LABS) return <Redirect href="/" />;
  return <PetLab />;
}
