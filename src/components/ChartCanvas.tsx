import { useEffect, useRef } from 'react';
import Chart from 'chart.js/auto';

interface ChartCanvasProps {
  type: 'bar' | 'line' | 'doughnut';
  labels: string[];
  datasets: Array<{
    label: string;
    data: number[];
    backgroundColor?: string | string[];
    borderColor?: string;
    borderRadius?: number;
  }>;
  height?: number;
}

export function ChartCanvas({ type, labels, datasets, height = 220 }: ChartCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;

    if (chartRef.current) {
      chartRef.current.destroy();
    }

    chartRef.current = new Chart(ctx, {
      type,
      data: {
        labels,
        datasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              boxWidth: 10,
              font: { family: 'DM Sans, sans-serif', size: 12 },
              color: '#475569',
            },
          },
        },
        scales:
          type === 'doughnut'
            ? undefined
            : {
                y: {
                  beginAtZero: true,
                  max: 100,
                  grid: { color: '#f1f5f9' },
                  ticks: { color: '#64748b', font: { size: 11 } },
                },
                x: {
                  grid: { display: false },
                  ticks: { color: '#475569', font: { size: 11 } },
                },
              },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [type, JSON.stringify(labels), JSON.stringify(datasets)]);

  return (
    <div style={{ height }} className="w-full">
      <canvas ref={canvasRef} />
    </div>
  );
}
