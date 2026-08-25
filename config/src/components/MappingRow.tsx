interface Props {
  remoteField: string;
  localField: string;
  localCols: string[];
  onChange: (val: string) => void;
}

export default function MappingRow({
  remoteField,
  localField,
  localCols,
  onChange,
}: Props) {
  return (
    <div className='grid grid-cols-2 gap-3 items-center'>
      <select
        className='bg-gray-800 rounded-lg px-3 py-2 text-white border border-gray-700 focus:outline-none focus:border-blue-500 text-sm'
        value={localField}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value=''>-- select column --</option>
        {localCols.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <div className='flex items-center gap-2'>
        <span className='text-gray-500 text-sm'>→</span>
        <span className='text-sm text-white bg-gray-800 border border-gray-700 rounded-lg px-3 py-2 flex-1'>
          {remoteField}
        </span>
      </div>
    </div>
  );
}
