import Image from "next/image";

/** The app's mark, in one place so the shell and the landing agree. */
export function Logo({ size }: { size: number }) {
  return (
    <Image
      src="/logo.svg"
      alt=""
      width={size}
      height={size}
      className="rounded-xl"
      aria-hidden="true"
      unoptimized
    />
  );
}
