import { useQuery } from '@tanstack/react-query';

type Book = {
  maSach: string;
  tenSach: string;
  tenTG: string;
  tenTL: string;
  soLuongKhaDung: number;
};

async function fetchCatalog(): Promise<Book[]> {
  const response = await fetch('http://127.0.0.1:3100/api/catalog');
  if (!response.ok) throw new Error('Không tải được danh mục');
  return response.json();
}

export default function App() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['catalog'],
    queryFn: fetchCatalog
  });

  if (isLoading) return <p>Đang tải danh mục...</p>;
  if (error) return <p>Lỗi tải danh mục.</p>;

  return (
    <main style={{ padding: '2rem', fontFamily: 'sans-serif' }}>
      <h1>Danh mục sách (React)</h1>
      <ul>
        {data?.map(book => (
          <li key={book.maSach}>
            {book.tenSach} — {book.tenTG} ({book.soLuongKhaDung} bản)
          </li>
        ))}
      </ul>
    </main>
  );
}