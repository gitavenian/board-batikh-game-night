import Link from 'next/link';

export default function Home() {
  return (
    <main>
      <h1>Board Batikh</h1>
      <ul>
        <li>
          <Link href="/host">/host — projector</Link>
        </li>
        <li>
          <Link href="/play">/play — phones</Link>
        </li>
        <li>
          <Link href="/admin">/admin — content editor</Link>
        </li>
      </ul>
    </main>
  );
}
