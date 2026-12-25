'use client';

import { useParams } from 'next/navigation';
import { ProductForm } from '@/components/product-form';

export default function EditProductPage() { return <ProductForm productId={String(useParams().id)} />; }
